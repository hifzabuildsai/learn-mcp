import { acceptedContent, inputRequired, inputResponse } from "@modelcontextprotocol/server";
import { z } from "zod";

import {
  confirmationFailed,
  confirmationPause,
  createConfirmationCodec,
  hashArgs,
  mapVerifyReason,
  mintConfirmation,
  setConfirmationBind,
  verifyConfirmation,
  type ConfirmationPause,
} from "./confirm.js";
import { requireTenant } from "./tenant.js";

const typedSchema = z.object({ typed: z.string() });

type ExtraLike = {
  mcpReq?: {
    inputResponses?: unknown;
    requestState?: <T>() => T | undefined;
  };
};

function asExtra(extra: unknown): ExtraLike | undefined {
  if (!extra || typeof extra !== "object") return undefined;
  return extra as ExtraLike;
}

export async function gateDestructive(opts: {
  tool: string;
  args: unknown;
  mustType: string;
  message: string;
  secret: string;
  confirmation?: string;
  confirmation_token?: string;
  extra?: unknown;
}): Promise<
  | { proceed: true }
  | { pause: ConfirmationPause | ReturnType<typeof inputRequired> }
  | { refuse: ReturnType<typeof confirmationFailed> }
> {
  const tenant = requireTenant();
  const argsHash = await hashArgs(opts.args);
  setConfirmationBind({
    orgId: tenant.orgId,
    userId: tenant.userId,
    tool: opts.tool,
    argsHash,
  });
  const codec = createConfirmationCodec(opts.secret);
  const expected = opts.mustType.trim();

  const mcpReq = asExtra(opts.extra)?.mcpReq;
  if (mcpReq) {
    const responses =
      mcpReq.inputResponses && typeof mcpReq.inputResponses === "object"
        ? (mcpReq.inputResponses as Record<string, unknown>)
        : undefined;
    const view = inputResponse(responses, "confirm");
    if (view.kind === "elicit" && view.action !== "accept") {
      return { refuse: confirmationFailed("typed") };
    }
    const accepted = acceptedContent(responses, "confirm", typedSchema);
    const state = mcpReq.requestState?.<{ tool: string; argsHash: string; mustType: string }>();
    if (accepted && state) {
      if (state.tool !== opts.tool || state.argsHash !== argsHash || state.mustType !== expected) {
        return { refuse: confirmationFailed("changed") };
      }
      if (accepted.typed.trim() !== expected) return { refuse: confirmationFailed("typed") };
      return { proceed: true };
    }
    if (accepted && !state) {
      return { refuse: confirmationFailed("missing") };
    }
    try {
      const token = await mintConfirmation(codec, {
        tool: opts.tool,
        argsHash,
        mustType: expected,
      });
      return {
        pause: inputRequired({
          inputRequests: {
            confirm: inputRequired.elicit({
              message: opts.message,
              requestedSchema: typedSchema,
            }),
          },
          requestState: token,
        }),
      };
    } catch {
      // Client did not advertise elicitation — two-call fallback below.
    }
  }

  if (opts.confirmation_token) {
    try {
      const payload = await verifyConfirmation(codec, opts.confirmation_token);
      if (payload.tool !== opts.tool || payload.argsHash !== argsHash || payload.mustType !== expected) {
        return { refuse: confirmationFailed("changed") };
      }
      if ((opts.confirmation ?? "").trim() !== expected) {
        return { refuse: confirmationFailed("typed") };
      }
      return { proceed: true };
    } catch (error) {
      return { refuse: confirmationFailed(mapVerifyReason(error)) };
    }
  }

  const token = await mintConfirmation(codec, {
    tool: opts.tool,
    argsHash,
    mustType: expected,
  });
  return { pause: confirmationPause(token, expected, opts.message) };
}
