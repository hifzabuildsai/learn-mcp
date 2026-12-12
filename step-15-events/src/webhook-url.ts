const PRIVATE_IPV4 = [
  /^127\./,
  /^10\./,
  /^0\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
];

function isPrivateIpv4(host: string): boolean {
  return PRIVATE_IPV4.some((pattern) => pattern.test(host));
}

/**
 * Webhook callbacks are fetched by the Worker. Refuse anything that is not
 * public https, and do not follow redirects (SSRF).
 */
export function checkWebhookUrl(raw: string): { ok: true; href: string } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "Webhook URL is not a valid URL." };
  }
  if (url.protocol !== "https:") {
    return { ok: false, error: "Webhook URL must use https." };
  }
  if (url.username || url.password) {
    return { ok: false, error: "Webhook URL must not include credentials." };
  }
  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return { ok: false, error: "Webhook URL host is not allowed." };
  }
  if (isPrivateIpv4(host) || host === "::1" || host === "[::1]" || host === "0:0:0:0:0:0:0:1") {
    return { ok: false, error: "Webhook URL host is not allowed." };
  }
  return { ok: true, href: url.href };
}

export function isWhsecSecret(secret: string): boolean {
  if (!secret.startsWith("whsec_")) return false;
  try {
    const raw = atob(secret.slice(6));
    return raw.length >= 24 && raw.length <= 64;
  } catch {
    return false;
  }
}

function bytesFromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64FromBytes(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = "";
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function signStandardWebhook(
  secret: string,
  msgId: string,
  timestampUnix: number,
  body: string,
): Promise<string> {
  const keyBytes = bytesFromBase64(secret.slice("whsec_".length));
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = `${msgId}.${timestampUnix}.${body}`;
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signed));
  return `v1,${base64FromBytes(sig)}`;
}
