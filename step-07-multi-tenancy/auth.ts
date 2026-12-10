/**
 * CLI entry for `npx auth generate`. Runtime Workers use src/auth.ts with the D1 binding.
 */
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import Database from "better-sqlite3";
import { Kysely, SqliteDialect } from "kysely";

import { fetchClientMetadataResource } from "./src/cimd-fetch.js";

const db = new Kysely({
  dialect: new SqliteDialect({
    database: new Database(":memory:"),
  }),
});

export const auth = betterAuth({
  appName: "Stockroom",
  baseURL: "http://127.0.0.1:8787",
  secret: "cli-schema-generation-only-not-a-real-secret",
  database: {
    db,
    type: "sqlite",
  },
  emailAndPassword: { enabled: true },
  disabledPaths: ["/token"],
  plugins: [
    jwt({ disableSettingJwtHeader: true }),
    organization(),
    mcp({
      loginPage: "/sign-in",
      consentPage: "/consent",
      resource: "http://127.0.0.1:8787/mcp",
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
    }),
    cimd({
      fetchClientMetadataResource,
      metadataProfile: "mcp-2026-07-28",
    }),
  ],
});