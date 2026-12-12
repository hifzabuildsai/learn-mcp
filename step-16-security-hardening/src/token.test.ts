import { describe, expect, it } from "vitest";

import { assertAccessToken, parseScopes } from "./token.js";

const audience = "https://learn-mcp-step-16.example.workers.dev/mcp";
const issuer = "https://learn-mcp-step-16.example.workers.dev";
const now = 1_700_000_000;

describe("access tokens are for this server only", () => {
  it("accepts a token with matching issuer, audience and future exp", () => {
    const check = assertAccessToken(
      { iss: issuer, aud: audience, exp: now + 3600, scope: "stockroom.read stockroom.write" },
      { audience, issuer, nowSeconds: now },
    );
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.scopes).toEqual(["stockroom.read", "stockroom.write"]);
  });

  it("refuses a token issued for another audience", () => {
    const check = assertAccessToken(
      { iss: issuer, aud: "https://billing.example.com/", exp: now + 3600 },
      { audience, issuer, nowSeconds: now },
    );
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.status).toBe(401);
      expect(check.error).toMatch(/not for this MCP server/);
    }
  });

  it("refuses a token from another issuer", () => {
    const check = assertAccessToken(
      { iss: "https://other.example.com", aud: audience, exp: now + 3600 },
      { audience, issuer, nowSeconds: now },
    );
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.error).toMatch(/issuer/);
  });

  it("refuses a token with no expiry or an expired exp", () => {
    expect(
      assertAccessToken({ iss: issuer, aud: audience }, { audience, issuer, nowSeconds: now }).ok,
    ).toBe(false);
    expect(
      assertAccessToken(
        { iss: issuer, aud: audience, exp: now - 1 },
        { audience, issuer, nowSeconds: now },
      ).ok,
    ).toBe(false);
  });

  it("parses space-separated scopes", () => {
    expect(parseScopes({ scope: "stockroom.read stockroom.admin" })).toEqual([
      "stockroom.read",
      "stockroom.admin",
    ]);
  });
});
