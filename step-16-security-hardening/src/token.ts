/**
 * Token checks this server must do itself (book 18.6). Better Auth verifies
 * the signature; we still refuse a token meant for another audience, from
 * another issuer, or with no / expired exp.
 */

export type TokenClaims = {
  sub?: unknown;
  aud?: unknown;
  iss?: unknown;
  exp?: unknown;
  scope?: unknown;
  scp?: unknown;
  org_id?: unknown;
};

export type TokenCheck = { ok: true; scopes: string[] } | { ok: false; status: 401; error: string };

function asStringList(value: unknown): string[] {
  if (typeof value === "string") {
    return value
      .split(/[\s,]+/)
      .map((part) => part.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string" && item.length > 0);
  }
  return [];
}

function audienceValues(aud: unknown): string[] {
  if (typeof aud === "string") return [aud];
  if (Array.isArray(aud)) return aud.filter((item): item is string => typeof item === "string");
  return [];
}

function normalizeResource(value: string): string {
  return value.replace(/\/$/, "").replace(/#.*$/, "");
}

export function parseScopes(claims: TokenClaims): string[] {
  const fromScope = asStringList(claims.scope);
  if (fromScope.length > 0) return fromScope;
  return asStringList(claims.scp);
}

/**
 * Defence in depth on top of requireMcpAuth: issuer, audience (this /mcp
 * resource only) and expiry. Missing exp is refused — an immortal token is
 * not acceptable for MCP.
 */
export function assertAccessToken(
  claims: TokenClaims,
  args: { audience: string; issuer: string; nowSeconds?: number },
): TokenCheck {
  const now = args.nowSeconds ?? Math.floor(Date.now() / 1000);
  const issuer = normalizeResource(args.issuer);
  const expectedAud = normalizeResource(args.audience);

  const iss = typeof claims.iss === "string" ? normalizeResource(claims.iss) : "";
  const allowedIssuers = new Set([issuer, `${issuer}/api/auth`]);
  if (!iss || !allowedIssuers.has(iss)) {
    return { ok: false, status: 401, error: "Access token issuer is not this server." };
  }

  const audiences = audienceValues(claims.aud).map(normalizeResource);
  if (!audiences.includes(expectedAud)) {
    return { ok: false, status: 401, error: "Access token is not for this MCP server." };
  }

  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp)) {
    return { ok: false, status: 401, error: "Access token is missing an expiry." };
  }
  if (claims.exp <= now) {
    return { ok: false, status: 401, error: "Access token has expired." };
  }

  return { ok: true, scopes: parseScopes(claims) };
}

/** This server never forwards a user's access token to another origin. */
export function isUserTokenPassthrough(headers: Headers): boolean {
  return headers.has("authorization");
}
