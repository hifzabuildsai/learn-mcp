import { describe, expect, it } from "vitest";

import { checkWebhookUrl, isWhsecSecret, signStandardWebhook } from "./webhook-url.js";

describe("webhook URLs are checked here (SSRF)", () => {
  it("allows a public https URL", () => {
    expect(checkWebhookUrl("https://hooks.example.com/stockroom")).toEqual({
      ok: true,
      href: "https://hooks.example.com/stockroom",
    });
  });

  it("refuses http, credentials, localhost and private addresses", () => {
    expect(checkWebhookUrl("http://hooks.example.com/stockroom").ok).toBe(false);
    expect(checkWebhookUrl("https://user:pass@hooks.example.com/stockroom").ok).toBe(false);
    expect(checkWebhookUrl("https://localhost/hook").ok).toBe(false);
    expect(checkWebhookUrl("https://127.0.0.1/hook").ok).toBe(false);
    expect(checkWebhookUrl("https://10.0.0.8/hook").ok).toBe(false);
    expect(checkWebhookUrl("https://192.168.1.10/hook").ok).toBe(false);
    expect(checkWebhookUrl("https://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(checkWebhookUrl("https://metadata.google.internal/").ok).toBe(false);
    expect(checkWebhookUrl("not a url").ok).toBe(false);
  });
});

describe("Standard Webhooks secrets", () => {
  it("requires whsec_ plus 24–64 decoded bytes", () => {
    const ok = `whsec_${btoa("a".repeat(32))}`;
    expect(isWhsecSecret(ok)).toBe(true);
    expect(isWhsecSecret("whsec_short")).toBe(false);
    expect(isWhsecSecret("not-whsec")).toBe(false);
  });

  it("signs the body so a duplicate payload can still be verified", async () => {
    const secret = `whsec_${btoa("b".repeat(32))}`;
    const sig = await signStandardWebhook(secret, "msg_1", 1_700_000_000, "{\"ok\":true}");
    expect(sig.startsWith("v1,")).toBe(true);
    expect(sig.length).toBeGreaterThan(8);
  });
});
