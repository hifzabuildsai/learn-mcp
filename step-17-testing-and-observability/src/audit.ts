import { requireTenant } from "./tenant.js";

export const INSERT_AUDIT_SQL = `
  INSERT INTO sales.audit_events (org_id, user_id, actor, tool, result, duration_ms)
  VALUES ($1, $2, $3, $4, $5, $6)
`;

export type AuditResult = "ok" | "error" | "input_required" | "denied";

export type AuditRecord = {
  tool: string;
  result: AuditResult;
  durationMs: number;
  errorType?: string;
  actor?: "user" | "service:user-state-alarm" | "service:queue" | "service:workflow";
};

/**
 * Structured log + Neon row. Never include arguments, tokens, emails, names
 * or other personal data.
 */
export function auditLogLine(
  tenant: { orgId: string; userId: string },
  record: AuditRecord,
): Record<string, string | number> {
  const line: Record<string, string | number> = {
    tool: record.tool,
    userId: tenant.userId,
    orgId: tenant.orgId,
    durationMs: record.durationMs,
    result: record.result,
    actor: record.actor ?? "user",
  };
  if (record.errorType) line.errorType = record.errorType;
  return line;
}

export function containsSecret(haystack: string, secrets: string[]): boolean {
  return secrets.some((secret) => secret.length >= 8 && haystack.includes(secret));
}

export async function writeAudit(record: AuditRecord): Promise<void> {
  const tenant = requireTenant();
  const line = auditLogLine(tenant, record);
  console.log(JSON.stringify({ audit: line }));
  try {
    const { forTenant } = await import("./db.js");
    await forTenant((client) =>
      client.query(INSERT_AUDIT_SQL, [
        tenant.orgId,
        tenant.userId,
        record.actor ?? "user",
        record.tool,
        record.result,
        record.durationMs,
      ]),
    );
  } catch (error) {
    console.error("audit write failed", error instanceof Error ? error.message : "unknown");
  }
}

export function toolResultFromJsonRpc(body: unknown): AuditResult {
  if (!body || typeof body !== "object") return "ok";
  const payload = body as { error?: unknown; result?: Record<string, unknown> };
  if (payload.error) return "error";
  const result = payload.result;
  if (!result) return "ok";
  if (result.resultType === "input_required") return "input_required";
  if (result.isError === true) return "error";
  if (result.structuredContent && typeof result.structuredContent === "object") {
    const structured = result.structuredContent as { needsConfirmation?: unknown };
    if (structured.needsConfirmation === true) return "input_required";
  }
  return "ok";
}

export function errorTypeFromJsonRpc(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const payload = body as { error?: { code?: unknown; message?: unknown }; result?: { isError?: unknown } };
  if (payload.error) {
    if (typeof payload.error.code === "number") return `jsonrpc:${payload.error.code}`;
    return "rpc_error";
  }
  if (payload.result?.isError === true) return "tool_error";
  return undefined;
}
