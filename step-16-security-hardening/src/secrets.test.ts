import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { auditLogLine, containsSecret } from "./audit.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      if (name.name === "node_modules" || name.name === ".wrangler" || name.name === "dist") continue;
      const path = join(dir, name.name);
      if (name.isDirectory()) walk(path);
      else if (/\.(ts|tsx|mjs|jsonc|example)$/.test(name.name) && name.name !== "secrets.test.ts") {
        out.push(path);
      }
    }
  };
  walk(root);
  return out;
}

describe("secrets stay out of code, logs and tool results", () => {
  it("does not hard-code Better Auth, HMAC or connector secrets", () => {
    const joined = sourceFiles()
      .filter((path) => !path.endsWith(".example") && !path.includes("worker-configuration"))
      .map((path) => readFileSync(path, "utf8"))
      .join("\n");
    expect(joined).not.toMatch(/BETTER_AUTH_SECRET=\S{16,}/);
    expect(joined).not.toMatch(/ELICITATION_HMAC_SECRET=\S{16,}/);
    expect(joined).not.toMatch(/sk_live_|whsec_[A-Za-z0-9+/=]{20,}/);
  });

  it("audit lines omit arguments, tokens and personal data", () => {
    const line = auditLogLine(
      { orgId: "org-1", userId: "user-1" },
      { tool: "remove_member", result: "ok", durationMs: 12 },
    );
    const serialized = JSON.stringify(line);
    expect(serialized).toContain("remove_member");
    expect(serialized).not.toMatch(/email|phone|password|Bearer|confirmation_token/i);
    expect(
      containsSecret(serialized, ["super-secret-value-32-bytes-long!!"]),
    ).toBe(false);
  });

  it("keeps .dev.vars.example as placeholders only", () => {
    const example = readFileSync(join(root, ".dev.vars.example"), "utf8");
    expect(example).toMatch(/ELICITATION_HMAC_SECRET=/);
    expect(example).toMatch(/replace-me/);
  });
});
