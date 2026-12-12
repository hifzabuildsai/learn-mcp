/**
 * Raw query string from the incoming request URL (no leading `?`).
 * Do not parse and re-serialize: that changes encoding and breaks `sig`.
 */
export function rawOAuthQueryFromRequestUrl(requestUrl: string): string {
  const q = requestUrl.indexOf("?");
  if (q === -1) return "";
  const rest = requestUrl.slice(q + 1);
  const hash = rest.indexOf("#");
  return hash === -1 ? rest : rest.slice(0, hash);
}