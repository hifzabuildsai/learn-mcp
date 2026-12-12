import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchClientMetadataResource } from "./cimd-fetch.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubFetch(status: number, headers?: Record<string, string>) {
  const fetchMock = vi.fn(async () => new Response(null, { status, headers }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("CIMD fetch transport", () => {
  it("refuses HTTP redirects 301, 302, 303, 307 and 308", async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      stubFetch(status, { location: "https://evil.example/client.json" });
      await expect(
        fetchClientMetadataResource("https://chatgpt.com/oauth/client.json"),
      ).rejects.toThrow(/refused redirect/);
    }
  });

  it("lets 304 Not Modified through so CIMD can revalidate with If-None-Match", async () => {
    stubFetch(304);
    const response = await fetchClientMetadataResource("https://chatgpt.com/oauth/client.json", {
      headers: { "If-None-Match": '"abc"' },
    });
    expect(response.status).toBe(304);
  });

  it("accepts 200", async () => {
    stubFetch(200);
    const response = await fetchClientMetadataResource("https://claude.ai/oauth.json");
    expect(response.status).toBe(200);
  });

  it("rejects non-HTTPS URLs", async () => {
    await expect(fetchClientMetadataResource("http://example.com/client.json")).rejects.toThrow(
      /HTTPS/,
    );
  });
});