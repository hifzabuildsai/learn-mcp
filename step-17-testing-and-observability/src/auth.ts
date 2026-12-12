import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";

import { fetchClientMetadataResource } from "./cimd-fetch.js";

export type AuthEnv = {
  AUTH: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
};

function resourceUrl(baseUrl: string): string {
  return new URL("/mcp", baseUrl).href;
}

function slugForUser(userId: string): string {
  return `personal-${userId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 16).toLowerCase()}`;
}

async function createPersonalCompany(db: D1Database, user: { id: string; email?: string | null }) {
  const existing = await db
    .prepare("SELECT organizationId FROM member WHERE userId = ? LIMIT 1")
    .bind(user.id)
    .first();
  if (existing) return;

  const orgId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const now = new Date().toISOString();
  const name = user.email ? `${user.email}'s company` : "Personal company";
  const slug = slugForUser(user.id);

  await db.batch([
    db
      .prepare(
        "INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)",
      )
      .bind(orgId, name, slug, now),
    db
      .prepare(
        "INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(memberId, orgId, user.id, "owner", now),
    db
      .prepare(
        "INSERT INTO tenant_directory (organizationId, tier, databaseBinding, createdAt) VALUES (?, 'shared', 'HYPERDRIVE', ?)",
      )
      .bind(orgId, now),
  ]);
}

export function createAuth(env: AuthEnv) {
  const baseURL = env.BETTER_AUTH_URL.replace(/\/$/, "");
  const resource = resourceUrl(baseURL);

  return betterAuth({
    appName: "Stockroom",
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
    database: env.AUTH,
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    trustedOrigins: [
      baseURL,
      "https://claude.ai",
      "https://chatgpt.com",
      "http://127.0.0.1:8787",
      "http://localhost:8787",
    ],
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
      },
    },
    disabledPaths: ["/token"],
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            try {
              await createPersonalCompany(env.AUTH, user);
            } catch (error) {
              console.error("Failed to create personal company after sign-up", error);
            }
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            try {
              await createPersonalCompany(env.AUTH, { id: session.userId });
            } catch (error) {
              console.error("Failed to ensure personal company on session create", error);
            }
            const row = await env.AUTH.prepare(
              "SELECT organizationId FROM member WHERE userId = ? LIMIT 1",
            )
              .bind(session.userId)
              .first<{ organizationId: string }>();
            if (!row) return { data: session };
            return {
              data: {
                ...session,
                activeOrganizationId: row.organizationId,
              },
            };
          },
        },
      },
    },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      organization(),
      mcp({
        loginPage: "/sign-in",
        consentPage: "/consent",
        resource,
        scopes: ["stockroom.read", "stockroom.write"],
        // CIMD is preferred (Claude and ChatGPT publish Client ID Metadata Documents).
        // DCR stays as the spec's fallback for older clients.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        postLogin: {
          // Unused while shouldRedirect is false (login → consent → client).
          // Do not point this at /sign-in: a continuation would look like a failed login.
          page: "/consent",
          shouldRedirect: () => false,
          consentReferenceId: (context: { session: Record<string, unknown> }) => {
            const orgId = context.session.activeOrganizationId;
            return typeof orgId === "string" ? orgId : undefined;
          },
        },
        customAccessTokenClaims: ({ referenceId }: { referenceId?: string }) => {
          const claims: Record<string, string> = {
            // requireScopes checks these strings. Live admin rights still come from D1.
            scope: "stockroom.read stockroom.write",
          };
          if (referenceId) claims.org_id = referenceId;
          return claims;
        },
      }),
      cimd({
        fetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;