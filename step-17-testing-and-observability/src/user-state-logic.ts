/** At most 20 write-tool calls per user per rolling minute. */
export const WRITE_LIMIT_PER_MINUTE = 20;
export const WRITE_WINDOW_MS = 60_000;
/** Drafts left untouched this long are cleared by the object's alarm. */
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

export type DraftLine = { product_id: string; quantity: number };

export type DraftState = {
  draftId: string;
  customer_id: string | null;
  ordered_at: string | null;
  items: DraftLine[];
  updatedAt: number;
  submittedOrderId: string | null;
};

export type ConsumeWriteResult =
  | { allowed: true; stamps: number[] }
  | { allowed: false; stamps: number[]; retryAfterMs: number; retryAtIso: string };

export function consumeWriteSlot(stamps: number[], now: number): ConsumeWriteResult {
  const fresh = stamps.filter((t) => now - t < WRITE_WINDOW_MS).sort((a, b) => a - b);
  if (fresh.length >= WRITE_LIMIT_PER_MINUTE) {
    const oldest = fresh[0] ?? now;
    const retryAfterMs = Math.max(1, WRITE_WINDOW_MS - (now - oldest));
    return {
      allowed: false,
      stamps: fresh,
      retryAfterMs,
      retryAtIso: new Date(now + retryAfterMs).toISOString(),
    };
  }
  return { allowed: true, stamps: [...fresh, now] };
}

export function writeLimitMessage(retryAtIso: string, retryAfterMs: number): string {
  const seconds = Math.ceil(retryAfterMs / 1000);
  return `Write limit reached: this user may make at most ${WRITE_LIMIT_PER_MINUTE} write-tool calls per minute. Try again after ${retryAtIso} (about ${seconds} seconds). Retrying sooner will not work.`;
}

export function emptyDraft(now: number, draftId: string = crypto.randomUUID()): DraftState {
  return {
    draftId,
    customer_id: null,
    ordered_at: null,
    items: [],
    updatedAt: now,
    submittedOrderId: null,
  };
}

export function addLine(
  draft: DraftState,
  input: {
    customer_id?: string;
    ordered_at?: string;
    product_id: string;
    quantity: number;
  },
  now: number,
): DraftState {
  const items = [...draft.items];
  const existing = items.findIndex((line) => line.product_id === input.product_id);
  if (existing >= 0) {
    const line = items[existing];
    if (line) {
      items[existing] = { product_id: line.product_id, quantity: line.quantity + input.quantity };
    }
  } else {
    items.push({ product_id: input.product_id, quantity: input.quantity });
  }
  return {
    ...draft,
    customer_id: input.customer_id ?? draft.customer_id,
    ordered_at: input.ordered_at ?? draft.ordered_at,
    items,
    updatedAt: now,
    submittedOrderId: null,
  };
}

export function draftIsStale(draft: DraftState, now: number): boolean {
  return now - draft.updatedAt >= DRAFT_TTL_MS;
}

export function nextAlarmAt(updatedAt: number): number {
  return updatedAt + DRAFT_TTL_MS;
}

export const EVENT_SUBS_KEY = "eventSubscriptions";
export const LAST_THRESHOLD_KEY = "lastThresholdSent";
export const SEEN_EVENTS_KEY = "seenEventIds";
export const SEEN_EVENTS_MAX = 50;

export type EventName = "order.created" | "sales.threshold_reached";

export type WebhookSubscription = {
  mode: "webhook";
  url: string;
  secret: string;
  refreshBefore: string;
  cursor: string | null;
};

export type PollInterest = {
  mode: "poll";
  cursor: string | null;
};

export type StoredSubscription = WebhookSubscription | PollInterest;
export type EventSubscriptions = Partial<Record<EventName, StoredSubscription>>;

export type LastThresholdSent = {
  month: string;
  threshold: number;
  eventId: string;
};

export function rememberEventId(ids: string[], eventId: string): { ids: string[]; duplicate: boolean } {
  if (ids.includes(eventId)) return { ids, duplicate: true };
  const next = [...ids, eventId];
  if (next.length > SEEN_EVENTS_MAX) next.splice(0, next.length - SEEN_EVENTS_MAX);
  return { ids: next, duplicate: false };
}

/** Company-wide outbox is unique; this stops a retried webhook for the same user. */
export function shouldAlertThreshold(
  last: LastThresholdSent | null,
  month: string,
  threshold: number,
): boolean {
  if (!last) return true;
  return last.month !== month || last.threshold !== threshold;
}

export function webhookStillLive(sub: StoredSubscription | undefined, nowMs: number): sub is WebhookSubscription {
  if (!sub || sub.mode !== "webhook") return false;
  return Date.parse(sub.refreshBefore) > nowMs;
}
