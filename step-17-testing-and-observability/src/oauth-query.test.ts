import { describe, expect, it } from "vitest";

import { rawOAuthQueryFromRequestUrl } from "./oauth-query.js";

describe("rawOAuthQueryFromRequestUrl", () => {
  it("keeps the original query bytes, including sig and ba_param", () => {
    const url =
      "https://example.com/sign-in?client_id=https%3A%2F%2Fclaude.ai%2Foauth.json&sig=ab+cd&ba_param=client_id&ba_param=sig";
    expect(rawOAuthQueryFromRequestUrl(url)).toBe(
      "client_id=https%3A%2F%2Fclaude.ai%2Foauth.json&sig=ab+cd&ba_param=client_id&ba_param=sig",
    );
  });

  it("returns empty when there is no query", () => {
    expect(rawOAuthQueryFromRequestUrl("https://example.com/sign-in")).toBe("");
  });
});