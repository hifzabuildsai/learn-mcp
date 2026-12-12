declare namespace Cloudflare {
  interface Env {
    AUTH: D1Database;
    SETTINGS: KVNamespace;
    BETTER_AUTH_SECRET: string;
    BETTER_AUTH_URL: string;
    HYPERDRIVE: Hyperdrive;
    HYPERDRIVE_ENTERPRISE: Hyperdrive;
    AI: Ai;
    USER_STATE: DurableObjectNamespace;
    ORDER_IMPORTS: Queue;
    EVENTS: Queue;
    SALES_REPORT: Workflow;
    ELICITATION_HMAC_SECRET: string;
    MCP_RATE_LIMIT: RateLimit;
  }
}

interface Env {
  AUTH: D1Database;
  SETTINGS: KVNamespace;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  HYPERDRIVE: Hyperdrive;
  HYPERDRIVE_ENTERPRISE: Hyperdrive;
  AI: Ai;
  USER_STATE: DurableObjectNamespace;
  ORDER_IMPORTS: Queue;
  EVENTS: Queue;
  SALES_REPORT: Workflow;
  ELICITATION_HMAC_SECRET: string;
  MCP_RATE_LIMIT: RateLimit;
}
