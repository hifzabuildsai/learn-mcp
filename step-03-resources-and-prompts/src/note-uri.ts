import { NOTE_ID_PATTERN } from "./notes-store.js";

const NOTE_URI_PREFIX = "note://";

export function noteResourceUri(id: string): string {
  return `${NOTE_URI_PREFIX}${id}`;
}

export function parseNoteResourceUri(uri: string): string | null {
  if (!uri.startsWith(NOTE_URI_PREFIX)) return null;
  const id = uri.slice(NOTE_URI_PREFIX.length);
  return NOTE_ID_PATTERN.test(id) ? id : null;
}