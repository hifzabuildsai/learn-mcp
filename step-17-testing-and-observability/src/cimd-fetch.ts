import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function hrefOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function isPublicHttpsUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("CIMD URL is not a valid URL");
  }
  if (url.protocol !== "https:") {
    throw new Error("CIMD URL must use HTTPS");
  }
  if (url.username || url.password) {
    throw new Error("CIMD URL must not contain credentials");
  }
  if (url.hash) {
    throw new Error("CIMD URL must not contain a fragment");
  }
  return url;
}

/**
 * Workers cannot use @better-auth/cimd/node (DNS pinning). Cloudflare fetch
 * still TLS-verifies the original hostname. We refuse redirects so a document
 * cannot bounce the Worker onto another host; 304 is allowed so CIMD can
 * revalidate a cached document with If-None-Match.
 */
export const fetchClientMetadataResource: ClientMetadataResourceFetch = async (input, init) => {
  const url = isPublicHttpsUrl(hrefOf(input));
  const response = await fetch(url, {
    ...init,
    method: init?.method ?? "GET",
    redirect: "manual",
    signal: init?.signal,
  });

  if (REDIRECT_STATUSES.has(response.status)) {
    throw new Error(`CIMD fetch refused redirect ${response.status} from ${url.href}`);
  }

  return response;
};