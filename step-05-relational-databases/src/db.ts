import { Client } from "pg";

/**
 * Open a short-lived pg client for one tool call.
 * The error listener stops a dropped connection from becoming an unhandled rejection.
 * Step 6 will put this behind Hyperdrive; step 5 talks to Neon with DATABASE_URL.
 */
export async function withSalesDb<T>(
  connectionString: string,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({ connectionString });
  client.on("error", (error) => {
    console.error("Neon pg client error", error);
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end().catch((error) => {
      console.error("Neon pg client end error", error);
    });
  }
}

export function asNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  if (typeof value === "bigint") return Number(value);
  return Number(value);
}
