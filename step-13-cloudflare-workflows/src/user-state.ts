import { DurableObject } from "cloudflare:workers";

import { tenantObjectName, type Tenant } from "./tenant.js";
import {
  addLine,
  consumeWriteSlot,
  draftIsStale,
  emptyDraft,
  nextAlarmAt,
  type DraftState,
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
      await this.ctx.storage.delete(DRAFT_KEY);
      return;
    }
    await this.ctx.storage.setAlarm(nextAlarmAt(draft.updatedAt));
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
