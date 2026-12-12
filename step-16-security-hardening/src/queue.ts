import { env } from "cloudflare:workers";

import { forTenant } from "./db.js";
import { handleEventQueueBatch } from "./event-delivery.js";
import { enqueueEventIds } from "./event-protocol.js";
import { EVENTS_QUEUE, EVENTS_DLQ } from "./events.js";
import { isTransientImportError, processImportMessage } from "./import-consumer.js";
import { ORDER_IMPORTS_DLQ, type ImportBatchMessage } from "./imports.js";
import { resolveTenant, runWithTenant, type IsolationTier, type Tenant } from "./tenant.js";

function isImportMessage(value: unknown): value is ImportBatchMessage {
  if (!value || typeof value !== "object") return false;
  const body = value as ImportBatchMessage;
  return (
    typeof body.importId === "string" &&
    Array.isArray(body.rows) &&
    body.envelope != null &&
    typeof body.envelope.orgId === "string" &&
    typeof body.envelope.userId === "string"
  );
}

async function companyTier(db: D1Database, orgId: string): Promise<IsolationTier> {
  const row = await db
    .prepare(`SELECT tier FROM tenant_directory WHERE organizationId = ? LIMIT 1`)
    .bind(orgId)
    .first<{ tier: string | null }>();
  return row?.tier === "enterprise" ? "enterprise" : "shared";
}

/**
 * Company and user come from the envelope (copied from requireTenant() / the
 * D1 member row when the tool queued the CSV), not from a raw session id.
 * Membership is re-read from D1 before every write.
 */
async function tenantForMessage(
  workerEnv: Env,
  message: ImportBatchMessage,
): Promise<{ tenant: Tenant; membership: Tenant | null }> {
  const membershipOrError = await resolveTenant(workerEnv.AUTH, {
    sub: message.envelope.userId,
    org_id: message.envelope.orgId,
  });
  const membership = "error" in membershipOrError ? null : membershipOrError;
  const tenant: Tenant = membership ?? {
    userId: message.envelope.userId,
    orgId: message.envelope.orgId,
    role: "member",
    tier: await companyTier(workerEnv.AUTH, message.envelope.orgId),
  };
  return { tenant, membership };
}

export async function handleQueueBatch(
  batch: MessageBatch<unknown>,
  workerEnv: Env = env,
): Promise<void> {
  if (batch.queue === EVENTS_QUEUE || batch.queue === EVENTS_DLQ) {
    await handleEventQueueBatch(batch, workerEnv);
    return;
  }
  const deadLetter = batch.queue === ORDER_IMPORTS_DLQ;
  for (const message of batch.messages) {
    try {
      if (!isImportMessage(message.body)) {
        message.ack();
        continue;
      }
      const { tenant, membership } = await tenantForMessage(workerEnv, message.body);
      const eventIds = await runWithTenant(tenant, () =>
        forTenant((client) =>
          processImportMessage(message.body as ImportBatchMessage, {
            membership,
            deadLetter,
            client,
          }),
        ),
      );
      try {
        await enqueueEventIds(workerEnv, message.body.envelope, eventIds);
      } catch {
        // Import COMMIT already wrote the outbox; kickUnpublished recovers.
      }
      message.ack();
    } catch (error) {
      if (isTransientImportError(error)) {
        message.retry();
        continue;
      }
      // Unexpected but likely permanent: retry a few times, then the DLQ consumer records the rows.
      message.retry();
    }
  }
}
