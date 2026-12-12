import { tracing } from "cloudflare:workers";

export async function withSpan<T>(
  name: string,
  attributes: Record<string, string | number | boolean>,
  fn: () => Promise<T>,
): Promise<T> {
  if (typeof tracing?.enterSpan !== "function") {
    return fn();
  }
  return tracing.enterSpan(name, async (span) => {
    for (const [key, value] of Object.entries(attributes)) {
      span.setAttribute(key, value);
    }
    try {
      return await fn();
    } catch (error) {
      span.setAttribute("error", true);
      span.setAttribute("error.type", error instanceof Error ? error.name : "unknown");
      throw error;
    }
  });
}