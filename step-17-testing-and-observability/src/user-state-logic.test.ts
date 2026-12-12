import { describe, expect, it } from "vitest";

import {
  addLine,
  consumeWriteSlot,
  draftIsStale,
  DRAFT_TTL_MS,
  emptyDraft,
  nextAlarmAt,
  rememberEventId,
  shouldAlertThreshold,
  webhookStillLive,
  WRITE_LIMIT_PER_MINUTE,
  writeLimitMessage,
} from "./user-state-logic.js";

class SerialGate {
  private chain = Promise.resolve();

  run<T>(fn: () => T): Promise<T> {
    const next = this.chain.then(fn);
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}

describe("per-user write limit", () => {
  it("allows 20 calls in a minute and refuses the 21st with a retry time", () => {
    const now = 1_700_000_000_000;
    let stamps: number[] = [];
    for (let i = 0; i < WRITE_LIMIT_PER_MINUTE; i += 1) {
      const result = consumeWriteSlot(stamps, now + i);
      expect(result.allowed).toBe(true);
      stamps = result.stamps;
    }
    const blocked = consumeWriteSlot(stamps, now + WRITE_LIMIT_PER_MINUTE);
    expect(blocked.allowed).toBe(false);
    if (blocked.allowed) return;
    expect(blocked.retryAfterMs).toBeGreaterThan(0);
    expect(writeLimitMessage(blocked.retryAtIso, blocked.retryAfterMs)).toMatch(/Try again after/);
    expect(writeLimitMessage(blocked.retryAtIso, blocked.retryAfterMs)).toMatch(
      /Retrying sooner will not work/,
    );
  });

  it("lets a slot free once the oldest call leaves the window", () => {
    const now = 1_700_000_000_000;
    let stamps: number[] = [];
    for (let i = 0; i < WRITE_LIMIT_PER_MINUTE; i += 1) {
      stamps = consumeWriteSlot(stamps, now).stamps;
    }
    const later = consumeWriteSlot(stamps, now + 60_000);
    expect(later.allowed).toBe(true);
  });

  it("caps at 20 when 40 calls start together and the object takes them in turn", async () => {
    const gate = new SerialGate();
    let stamps: number[] = [];
    const now = 1_700_000_000_000;
    const results = await Promise.all(
      Array.from({ length: 40 }, () =>
        gate.run(() => {
          const result = consumeWriteSlot(stamps, now);
          stamps = result.stamps;
          return result;
        }),
      ),
    );
    expect(results.filter((result) => result.allowed)).toHaveLength(20);
    expect(results.filter((result) => !result.allowed)).toHaveLength(20);
  });
});

describe("draft lines", () => {
  it("combines quantity when the same product is added twice", () => {
    const now = 10;
    const started = addLine(
      emptyDraft(now, "11111111-1111-4111-8111-111111111111"),
      { customer_id: "31111111-1111-4111-8111-111111111111", product_id: "p1", quantity: 2 },
      now,
    );
    const next = addLine(started, { product_id: "p1", quantity: 3 }, now + 1);
    expect(next.items).toEqual([{ product_id: "p1", quantity: 5 }]);
    expect(next.customer_id).toBe("31111111-1111-4111-8111-111111111111");
  });

  it("treats a draft as stale after 24 hours untouched", () => {
    const now = 1_000;
    const draft = emptyDraft(now);
    expect(draftIsStale(draft, now + DRAFT_TTL_MS - 1)).toBe(false);
    expect(draftIsStale(draft, now + DRAFT_TTL_MS)).toBe(true);
    expect(nextAlarmAt(now)).toBe(now + DRAFT_TTL_MS);
  });
});

describe("event delivery state on UserState", () => {
  it("ignores a duplicate event id", () => {
    const first = rememberEventId([], "order:org:1");
    expect(first.duplicate).toBe(false);
    const second = rememberEventId(first.ids, "order:org:1");
    expect(second.duplicate).toBe(true);
    expect(second.ids).toEqual(["order:org:1"]);
  });

  it("alerts a threshold once per month and threshold value", () => {
    expect(shouldAlertThreshold(null, "2026-12", 50_000)).toBe(true);
    expect(
      shouldAlertThreshold({ month: "2026-12", threshold: 50_000, eventId: "e1" }, "2026-12", 50_000),
    ).toBe(false);
    expect(
      shouldAlertThreshold({ month: "2026-12", threshold: 50_000, eventId: "e1" }, "2027-01", 50_000),
    ).toBe(true);
    expect(
      shouldAlertThreshold({ month: "2026-12", threshold: 50_000, eventId: "e1" }, "2026-12", 80_000),
    ).toBe(true);
  });

  it("treats an expired webhook as dead", () => {
    const now = Date.parse("2026-12-11T12:00:00.000Z");
    expect(
      webhookStillLive(
        {
          mode: "webhook",
          url: "https://hooks.example.com/x",
          secret: "whsec_x",
          refreshBefore: "2026-12-11T11:00:00.000Z",
          cursor: null,
        },
        now,
      ),
    ).toBe(false);
    expect(webhookStillLive({ mode: "poll", cursor: null }, now)).toBe(false);
  });
});
