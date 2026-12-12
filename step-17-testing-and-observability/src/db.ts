import { Client } from "pg";
import { env } from "cloudflare:workers";

import { hyperdriveFor } from "./router.js";
import { requireTenant } from "./tenant.js";
import { withSpan } from "./tracing.js";

/**
 * Open a short-lived pg client through the Hyperdrive the tenant router picks.
 * Hyperdrive pools the real Neon connections; each tool still creates a Client
 * (cheap) and must not keep it in module memory.
 */
export async function withHyperdriveClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const tenant = requireTenant();
  const hyperdrive = hyperdriveFor(env, tenant);
  const client = new Client({ connectionString: hyperdrive.connectionString });
  client.on("error", (error) => {
    console.error("Hyperdrive pg client error", error);
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch((error) => {
      console.error("Hyperdrive pg client end error", error);
    });
  }
}

/**
 * One company per transaction (book lesson 19.9).
 * Opens a transaction, sets app.tenant_id from the verified token only
 * (`set_config(..., true)` so it dies with the COMMIT/ROLLBACK), runs the
 * tool body, then commits. A pooled connection can never leak the last tenant.
 * Shared and enterprise companies use the same helper; only the router differs.
 */
export async function forTenant<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const { orgId } = requireTenant();
  return withSpan("neon.query", { "db.system": "postgresql", "tenant.org_id": orgId }, () =>
    withHyperdriveClient(async (client) => {
      await client.query("BEGIN");
      try {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch((rollbackError) => {
          console.error("Hyperdrive pg rollback error", rollbackError);
        });
        throw error;
      }
    }),
  );
}

export function asNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  if (typeof value === "bigint") return Number(value);
  return Number(value);
}

/** Same wording whether the row is missing or belongs to another company. */
export const NOT_FOUND = "Not found.";
