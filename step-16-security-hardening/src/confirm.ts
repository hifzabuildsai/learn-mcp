import { createRequestStateCodec, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

import { requireTenant } from "./tenant.js";

export const CONFIRMATION_TTL_SECONDS = 300;

export type ConfirmPayload = {
  tool: string;
  argsHash: string;
  mustType: string;
};

export type ConfirmationBind = {
  orgId: string;
  userId: string;
  tool: string;
  argsHash: string;
};

const bindStore = new Map<string, ConfirmationBind>();
let activeBind: ConfirmationBind | null = null;

export function canonicalArgs(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalArgs).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => key !== "confirmation" && key !== "confirmation_token")
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalArgs(record[key])}`).join(",")}}`;
}

export async function hashArgs(args: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalArgs(args)));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * What our bind function puts into the codec: company, user, tool name and a
 * hash of the tool arguments (confirmation fields stripped). The codec HMAC-tags
 * this string; it never appears in clear on the wire. Changing any of these
 * values makes verify throw `'bind'`.
 */
export function confirmationBindString(bind: ConfirmationBind): string {
  return `${bind.orgId}\0${bind.userId}\0${bind.tool}\0${bind.argsHash}`;
}

export function setConfirmationBind(bind: ConfirmationBind): void {
  activeBind = bind;
  bindStore.set(`${bind.orgId}:${bind.userId}`, bind);
}

export function clearConfirmationBind(): void {
  activeBind = null;
}

function bindFromAls(): string {
  if (!activeBind) {
    const tenant = requireTenant();
    throw new Error(`Confirmation bind missing for ${tenant.orgId}`);
  }
  return confirmationBindString(activeBind);
}

export function createConfirmationCodec(secret: string, ttlSeconds = CONFIRMATION_TTL_SECONDS) {
  if (new TextEncoder().encode(secret).length < 32) {
    throw new RangeError("ELICITATION_HMAC_SECRET must be at least 32 bytes.");
  }
  return createRequestStateCodec<ConfirmPayload>({
    key: secret,
    ttlSeconds,
    bind: (_ctx: ServerContext) => bindFromAls(),
  });
}

const dummyCtx = {} as ServerContext;

export async function mintConfirmation(
  codec: ReturnType<typeof createConfirmationCodec>,
  payload: ConfirmPayload,
): Promise<string> {
  return codec.mint(payload, dummyCtx);
}

export async function verifyConfirmation(
  codec: ReturnType<typeof createConfirmationCodec>,
  token: string,
): Promise<ConfirmPayload> {
  return codec.verify(token, dummyCtx);
}

export const confirmationInputFields = {
  confirmation: z
    .string()
    .min(1)
    .max(80)
    .optional()
    .describe("Type the confirmation word or id the tool asked for. Clients with elicitation send this through the form instead."),
  confirmation_token: z
    .string()
    .min(16)
    .max(4000)
    .optional()
    .describe("Sealed token from the first call, for clients that do not support elicitation."),
};

export type ConfirmationPause = {
  content: { type: "text"; text: string }[];
  structuredContent: {
    needsConfirmation: true;
    confirmation_token: string;
    mustType: string;
    expiresInSeconds: number;
  };
};

export function confirmationPause(token: string, mustType: string, message: string): ConfirmationPause {
  return {
    content: [
      {
        type: "text",
        text: `${message} Type ${mustType} and send confirmation_token on the next call. Do not send passwords, tokens or payment details.`,
      },
    ],
    structuredContent: {
      needsConfirmation: true,
      confirmation_token: token,
      mustType,
      expiresInSeconds: CONFIRMATION_TTL_SECONDS,
    },
  };
}

export function confirmationFailed(reason: "missing" | "changed" | "expired" | "bind" | "typed"): {
  content: { type: "text"; text: string }[];
  isError: true;
} {
  const text =
    reason === "typed"
      ? "Confirmation text did not match. The action was not run."
      : "Confirmation was refused (missing, changed, expired, or bound to another user). The action was not run.";
  return { content: [{ type: "text", text }], isError: true };
}

export function mapVerifyReason(error: unknown): "changed" | "expired" | "bind" | "missing" {
  const message = error instanceof Error ? error.message : String(error);
  if (message === "expired") return "expired";
  if (message === "bind") return "bind";
  if (message === "mac" || message === "malformed") return "changed";
  return "missing";
}
