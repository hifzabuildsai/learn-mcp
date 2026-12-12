import { forTenant } from "./db.js";
import {
  EVENT_SALES_THRESHOLD,
  EVENTS_DLQ,
  isEventQueueMessage,
  loadOutbox,
  markOutboxPublished,
  occurrenceFromOutbox,
  type EventQueueMessage,
  type OutboxRow,
  type ThresholdReachedData,
} from "./events.js";
import { resolveTenant, runWithTenant, tenantObjectName, type IsolationTier, type Tenant } from "./tenant.js";
import { userStateFor } from "./user-state.js";
import { checkWebhookUrl, signStandardWebhook } from "./webhook-url.js";

async function companyTier(db: D1Database, orgId: string): Promise<IsolationTier> {
  const row = await db
    .prepare(`SELECT tier FROM tenant_directory WHERE organizationId = ? LIMIT 1`)
    .bind(orgId)
    .first<{ tier: string | null }>();
  return row?.tier === "enterprise" ? "enterprise" : "shared";
}

async function membersOfCompany(db: D1Database, orgId: string): Promise<string[]> {
  const result = await db
    .prepare(`SELECT userId FROM member WHERE organizationId = ?`)
    .bind(orgId)
    .all<{ userId: string }>();
  return (result.results ?? []).map((row) => row.userId);
}

async function postWebhook(args: {
  url: string;
  secret: string;
  subscriptionId: string;
  occurrence: ReturnType<typeof occurrenceFromOutbox>;
}): Promise<void> {
  const body = JSON.stringify({
    eventId: args.occurrence.eventId,
    name: args.occurrence.name,
    timestamp: args.occurrence.timestamp,
    data: args.occurrence.data,
    cursor: args.occurrence.cursor,
  });
  const timestampUnix = Math.floor(Date.now() / 1000);
  const msgId = `msg_${args.occurrence.eventId}`;
  const signature = await signStandardWebhook(args.secret, msgId, timestampUnix, body);
  const response = await fetch(args.url, {
    method: "POST",
    redirect: "manual",
    headers: {
      "content-type": "application/json",
      "webhook-id": msgId,
      "webhook-timestamp": String(timestampUnix),
      "webhook-signature": signature,
      "X-MCP-Subscription-Id": args.subscriptionId,
    },
    body,
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error("Webhook redirected; delivery refused.");
  }
  if (!response.ok) {
    throw new Error(`Webhook HTTP ${response.status}`);
  }
}

async function deliverToUser(
  workerEnv: Env,
  orgId: string,
  userId: string,
  row: OutboxRow,
): Promise<void> {
  const membership = await resolveTenant(workerEnv.AUTH, { sub: userId, org_id: orgId });
  const stub = userStateFor(workerEnv, { orgId, userId });
  if ("error" in membership) {
    await stub.dropAllSubscriptions();
    return;
  }
  const webhook = await stub.liveWebhook(row.name);
  if (!webhook) return;
  const checked = checkWebhookUrl(webhook.url);
  if (!checked.ok) {
    await stub.dropSubscription(row.name, webhook.url);
    return;
  }
  const occurrence = occurrenceFromOutbox(row);
  const threshold =
    row.name === EVENT_SALES_THRESHOLD ? (row.payload as ThresholdReachedData) : null;
  const deliver = await stub.shouldDeliver({
    eventId: row.event_id,
    name: row.name,
    month: threshold?.month,
    threshold: threshold?.threshold,
  });
  if (!deliver) return;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${userId}|${webhook.url}|${row.name}`),
  );
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  await postWebhook({
    url: checked.href,
    secret: webhook.secret,
    subscriptionId: `sub_${hex.slice(0, 16)}`,
    occurrence,
  });
  await stub.markDelivered({
    eventId: row.event_id,
    name: row.name,
    month: threshold?.month,
    threshold: threshold?.threshold,
  });
}

/**
 * After COMMIT, fan out one outbox row to same-company subscribers. Membership
 * is re-read from D1; a removed user is dropped and does not receive the event.
 */
export async function deliverOutboxEvent(workerEnv: Env, message: EventQueueMessage): Promise<void> {
  const { envelope, eventId } = message;
  const membershipOrError = await resolveTenant(workerEnv.AUTH, {
    sub: envelope.userId,
    org_id: envelope.orgId,
  });
  const membership = "error" in membershipOrError ? null : membershipOrError;
  const tenant: Tenant = membership ?? {
    userId: envelope.userId,
    orgId: envelope.orgId,
    role: "member",
    tier: await companyTier(workerEnv.AUTH, envelope.orgId),
  };

  await runWithTenant(tenant, async () => {
    const row = await forTenant((client) => loadOutbox(client, envelope.orgId, eventId));
    if (!row) return;
    if (row.org_id !== envelope.orgId) return;
    const userIds = await membersOfCompany(workerEnv.AUTH, envelope.orgId);
    const failures: string[] = [];
    for (const userId of userIds) {
      try {
        await deliverToUser(workerEnv, envelope.orgId, userId, row);
      } catch {
        failures.push(tenantObjectName({ orgId: envelope.orgId, userId }));
      }
    }
    if (failures.length > 0) {
      throw new Error(`Delivery failed for ${failures.join(", ")}`);
    }
    await forTenant((client) => markOutboxPublished(client, envelope.orgId, eventId));
  });
}

export async function handleEventQueueBatch(
  batch: MessageBatch<unknown>,
  workerEnv: Env,
): Promise<void> {
  const deadLetter = batch.queue === EVENTS_DLQ;
  for (const message of batch.messages) {
    try {
      if (!isEventQueueMessage(message.body)) {
        message.ack();
        continue;
      }
      if (deadLetter) {
        message.ack();
        continue;
      }
      await deliverOutboxEvent(workerEnv, message.body);
      message.ack();
    } catch {
      message.retry();
    }
  }
}
