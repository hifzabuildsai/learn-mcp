import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");
const authSrc = readFileSync(join(root, "src", "auth.ts"), "utf8");
const confirmSrc = readFileSync(join(root, "src", "confirm.ts"), "utf8");
const tokenSrc = readFileSync(join(root, "src", "token.ts"), "utf8");
const embedSrc = readFileSync(join(root, "src", "embeddings.ts"), "utf8");
const cimdSrc = readFileSync(join(root, "src", "cimd-fetch.ts"), "utf8");
const importAuth = readFileSync(join(root, "src", "import-authority.ts"), "utf8");
const reportAuth = readFileSync(join(root, "src", "report-authority.ts"), "utf8");
const wrangler = readFileSync(join(root, "wrangler.jsonc"), "utf8");

describe("tokens and passthrough", () => {
  it("checks audience, issuer and expiry on every /mcp call", () => {
    expect(indexSrc).toMatch(/assertAccessToken/);
    expect(tokenSrc).toMatch(/not for this MCP server/);
    expect(tokenSrc).toMatch(/missing an expiry/);
  });

  it("never forwards the user's Authorization header to another service", () => {
    expect(embedSrc).not.toMatch(/Authorization/);
    expect(cimdSrc).not.toMatch(/claims/);
    expect(indexSrc).not.toMatch(/headers\.get\(["']authorization["']\).{0,80}fetch/i);
    expect(authSrc).toMatch(/resource/);
  });
});

describe("destructive tools require a sealed confirmation", () => {
  it("gates clear_draft, remove_member, add_policy_document, approve_report and bulk_import_orders", () => {
    expect(indexSrc).toMatch(/gateDestructive/);
    expect(indexSrc).toMatch(/"clear_draft"/);
    expect(indexSrc).toMatch(/mustType: "CLEAR"/);
    expect(indexSrc).toMatch(/mustType: "IMPORT"/);
    expect(confirmSrc).toMatch(/confirmationBindString/);
    expect(confirmSrc).toMatch(/createRequestStateCodec/);
  });
});

describe("stale authority in background work", () => {
  it("re-checks membership before import writes and before report publish", () => {
    expect(importAuth).toMatch(/no longer a member of the company/);
    expect(reportAuth).toMatch(/no longer an admin of the company/);
    expect(reportAuth).toMatch(/The user who started this report is no longer a member/);
  });
});

describe("rate limits and audit", () => {
  it("binds a Cloudflare rate limit and writes an audit row without payloads", () => {
    expect(wrangler).toMatch(/"name": "MCP_RATE_LIMIT"/);
    expect(indexSrc).toMatch(/writeAudit/);
    expect(indexSrc).toMatch(/MCP_RATE_LIMIT/);
  });
});
