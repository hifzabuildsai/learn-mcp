import { describe, expect, it } from "vitest";

import {
  confirmationBindString,
  createConfirmationCodec,
  hashArgs,
  mintConfirmation,
  setConfirmationBind,
  verifyConfirmation,
} from "../../src/confirm.js";
import { runWithTenant, tenantKey, tenantObjectName } from "../../src/tenant.js";
import { consumeWriteSlot, WRITE_LIMIT_PER_MINUTE } from "../../src/user-state-logic.js";

const orgA = "11111111-1111-4111-8111-111111111111";
const orgB = "22222222-2222-4222-8222-222222222222";
const secret = "c".repeat(32);

describe("Workers runtime: tenant helpers", () => {
  it("builds KV keys and Durable Object names from the verified company", () => {
    const a = { userId: "ua", orgId: orgA, role: "owner" as const, tier: "shared" as const };
    const b = { userId: "ub", orgId: orgB, role: "owner" as const, tier: "shared" as const };
    expect(tenantKey(a, "settings")).not.toBe(tenantKey(b, "settings"));
    expect(tenantObjectName(a)).toBe(`org:${orgA}:user:ua`);
    expect(tenantObjectName({ userId: "same", orgId: orgA, role: "member", tier: "shared" })).not.toBe(
      tenantObjectName({ userId: "same", orgId: orgB, role: "member", tier: "shared" }),
    );
  });
});

describe("Workers runtime: confirmation HMAC", () => {
  it("round-trips and refuses a token bound to another company", async () => {
    await runWithTenant({ userId: "u1", orgId: orgA, role: "owner", tier: "shared" }, async () => {
      const argsHash = await hashArgs({ email: "a@example.com" });
      setConfirmationBind({ orgId: orgA, userId: "u1", tool: "remove_member", argsHash });
      const token = await mintConfirmation(createConfirmationCodec(secret), {
        tool: "remove_member",
        argsHash,
        mustType: "a@example.com",
      });
      const payload = await verifyConfirmation(createConfirmationCodec(secret), token);
      expect(payload.tool).toBe("remove_member");
    });

    let stolen = "";
    await runWithTenant({ userId: "u1", orgId: orgA, role: "owner", tier: "shared" }, async () => {
      const hash = await hashArgs({ email: "a@example.com" });
      setConfirmationBind({ orgId: orgA, userId: "u1", tool: "remove_member", argsHash: hash });
      stolen = await mintConfirmation(createConfirmationCodec(secret), {
        tool: "remove_member",
        argsHash: hash,
        mustType: "a@example.com",
      });
    });
    await runWithTenant({ userId: "u2", orgId: orgB, role: "owner", tier: "shared" }, async () => {
      const argsHash = await hashArgs({ email: "a@example.com" });
      setConfirmationBind({ orgId: orgB, userId: "u2", tool: "remove_member", argsHash });
      await expect(verifyConfirmation(createConfirmationCodec(secret), stolen)).rejects.toThrow(/bind/);
    });
  });

  it("does not put secrets in the bind string", () => {
    expect(confirmationBindString({ orgId: orgA, userId: "u1", tool: "clear_draft", argsHash: "ab" })).not.toMatch(
      /password|Bearer/i,
    );
  });
});

describe("Workers runtime: write rate limit", () => {
  it("allows 20 writes in a minute and refuses the 21st", () => {
    const now = 1_700_000_000_000;
    let stamps: number[] = [];
    for (let i = 0; i < WRITE_LIMIT_PER_MINUTE; i += 1) {
      const result = consumeWriteSlot(stamps, now + i);
      expect(result.allowed).toBe(true);
      stamps = result.stamps;
    }
    expect(consumeWriteSlot(stamps, now + WRITE_LIMIT_PER_MINUTE).allowed).toBe(false);
  });
});
