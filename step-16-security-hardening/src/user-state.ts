import { DurableObject } from "cloudflare:workers";

import { tenantObjectName, type Tenant } from "./tenant.js";
import {
  addLine,
  consumeWriteSlot,
  draftIsStale,
  emptyDraft,
  EVENT_SUBS_KEY,
  LAST_THRESHOLD_KEY,
  nextAlarmAt,
  rememberEventId,
  SEEN_EVENTS_KEY,
  shouldAlertThreshold,
  webhookStillLive,
  type DraftState,
  type EventName,
  type EventSubscriptions,
  type LastThresholdSent,
  type StoredSubscription,
  type WebhookSubscription,
} from "./user-state-logic.js";

const DRAFT_KEY = "draft";
const STAMPS_KEY = "writeStamps";

/**
 * One named object per signed-in user. Storage is strongly consistent for this
 * name; in-memory fields are lost if Cloudflare evicts the isolate, so every
 * change is written before the RPC returns.
 *
 * The MCP handler stays stateless (`createMcpHandler`). This is not the old
 * McpAgent pattern of one Durable Object per protocol session.
 */
export class UserState extends DurableObject<Env> {
  async consumeWriteSlot(): Promise<
    { allowed: true } | { allowed: false; retryAfterMs: number; retryAtIso: string }
  > {
    const now = Date.now();
    const stamps = (await this.ctx.storage.get<number[]>(STAMPS_KEY)) ?? [];
    const result = consumeWriteSlot(stamps, now);
    await this.ctx.storage.put(STAMPS_KEY, result.stamps);
    if (!result.allowed) {
      return {
        allowed: false,
        retryAfterMs: result.retryAfterMs,
        retryAtIso: result.retryAtIso,
      };
    }
    return { allowed: true };
  }

  async viewDraft(): Promise<DraftState | null> {
    return (await this.ctx.storage.get<DraftState>(DRAFT_KEY)) ?? null;
  }

  async addToDraft(input: {
    customer_id?: string;
    ordered_at?: string;
    product_id: string;
    quantity: number;
  }): Promise<DraftState> {
    const now = Date.now();
    const stored = await this.ctx.storage.get<DraftState>(DRAFT_KEY);
    const base = !stored || stored.submittedOrderId ? emptyDraft(now) : stored;
    const next = addLine(base, input, now);
    await this.ctx.storage.put(DRAFT_KEY, next);
    await this.ctx.storage.setAlarm(nextAlarmAt(now));
    return next;
  }

  async clearDraft(): Promise<void> {
    await this.ctx.storage.delete(DRAFT_KEY);
    if ((await this.ctx.storage.getAlarm()) != null) {
      await this.ctx.storage.deleteAlarm();
    }
  }

  async markSubmitted(orderId: string): Promise<DraftState | null> {
    const current = await this.ctx.storage.get<DraftState>(DRAFT_KEY);
    if (!current) return null;
    const next: DraftState = {
      ...current,
      submittedOrderId: orderId,
      updatedAt: Date.now(),
    };
    await this.ctx.storage.put(DRAFT_KEY, next);
    return next;
  }

  /**
   * Cloudflare wakes this object even when no tool call is in flight.
   * If the isolate was evicted, storage still holds the draft; class fields do not.
   */
  async alarm(): Promise<void> {
    const draft = await this.ctx.storage.get<DraftState>(DRAFT_KEY);
    if (!draft) return;
    const now = Date.now();
    if (draftIsStale(draft, now)) {
      console.log(
        JSON.stringify({
          audit: {
            actor: "service:user-state-alarm",
            tool: "clear_stale_draft",
            result: "ok",
          },
        }),
      );
      await this.ctx.storage.delete(DRAFT_KEY);
      return;
    }
    await this.ctx.storage.setAlarm(nextAlarmAt(draft.updatedAt));
  }

  async getSubscriptions(): Promise<EventSubscriptions> {
    return (await this.ctx.storage.get<EventSubscriptions>(EVENT_SUBS_KEY)) ?? {};
  }

  async putSubscription(name: EventName, sub: StoredSubscription): Promise<void> {
    const current = (await this.ctx.storage.get<EventSubscriptions>(EVENT_SUBS_KEY)) ?? {};
    current[name] = sub;
    await this.ctx.storage.put(EVENT_SUBS_KEY, current);
  }

  async dropSubscription(name: EventName, url?: string): Promise<boolean> {
    const current = (await this.ctx.storage.get<EventSubscriptions>(EVENT_SUBS_KEY)) ?? {};
    const existing = current[name];
    if (!existing) return false;
    if (url && existing.mode === "webhook" && existing.url !== url) return false;
    delete current[name];
    await this.ctx.storage.put(EVENT_SUBS_KEY, current);
    return true;
  }

  async dropAllSubscriptions(): Promise<void> {
    await this.ctx.storage.delete(EVENT_SUBS_KEY);
  }

  async liveWebhook(name: EventName, nowMs: number = Date.now()): Promise<WebhookSubscription | null> {
    const current = (await this.ctx.storage.get<EventSubscriptions>(EVENT_SUBS_KEY)) ?? {};
    const sub = current[name];
    return webhookStillLive(sub, nowMs) ? sub : null;
  }

  async shouldDeliver(args: {
    eventId: string;
    name: EventName;
    month?: string;
    threshold?: number;
  }): Promise<boolean> {
    const seen = (await this.ctx.storage.get<string[]>(SEEN_EVENTS_KEY)) ?? [];
    if (seen.includes(args.eventId)) return false;
    if (args.name === "sales.threshold_reached" && args.month != null && args.threshold != null) {
      const last = (await this.ctx.storage.get<LastThresholdSent>(LAST_THRESHOLD_KEY)) ?? null;
      if (!shouldAlertThreshold(last, args.month, args.threshold)) return false;
    }
    return true;
  }

  async markDelivered(args: {
    eventId: string;
    name: EventName;
    month?: string;
    threshold?: number;
  }): Promise<void> {
    const seen = (await this.ctx.storage.get<string[]>(SEEN_EVENTS_KEY)) ?? [];
    const remembered = rememberEventId(seen, args.eventId);
    await this.ctx.storage.put(SEEN_EVENTS_KEY, remembered.ids);
    if (args.name === "sales.threshold_reached" && args.month != null && args.threshold != null) {
      await this.ctx.storage.put(LAST_THRESHOLD_KEY, {
        month: args.month,
        threshold: args.threshold,
        eventId: args.eventId,
      });
    }
  }
}

/** Name from the verified token only — never from tool input. */
export function userStateFor(
  env: Pick<Env, "USER_STATE">,
  tenant: Pick<Tenant, "orgId" | "userId">,
): DurableObjectStub<UserState> {
  const id = env.USER_STATE.idFromName(tenantObjectName(tenant));
  return env.USER_STATE.get(id) as DurableObjectStub<UserState>;
}
