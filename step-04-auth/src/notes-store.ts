import { z } from "zod";

import { noteKeyPrefix, noteKvKey } from "./tenant.js";

export const NOTE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const NoteRecordSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(120),
  body: z.string().min(1).max(8_000),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type NoteRecord = z.infer<typeof NoteRecordSchema>;

export const NoteSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type NoteSummary = z.infer<typeof NoteSummarySchema>;

export type ListSort = "created_desc" | "created_asc" | "title_asc";

export type NoteOwner = { orgId: string; userId: string };

async function listOwnedIds(kv: KVNamespace, owner: NoteOwner): Promise<string[]> {
  const prefix = noteKeyPrefix(owner.orgId, owner.userId);
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list({ prefix, cursor });
    for (const key of page.keys) {
      const id = key.name.slice(prefix.length);
      if (NOTE_ID_PATTERN.test(id)) ids.push(id);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return ids;
}

export async function listNotes(
  kv: KVNamespace,
  owner: NoteOwner,
  sort: ListSort,
  limit: number,
): Promise<{ notes: NoteSummary[]; total: number }> {
  const ids = await listOwnedIds(kv, owner);
  const summaries: NoteSummary[] = [];

  for (const id of ids) {
    const raw = await kv.get(noteKvKey(owner.orgId, owner.userId, id), "json");
    if (raw === null) continue;
    const parsed = NoteRecordSchema.safeParse(raw);
    if (!parsed.success) continue;
    const { title, createdAt, updatedAt } = parsed.data;
    summaries.push({ id, title, createdAt, updatedAt });
  }

  const sorted = [...summaries].sort((a, b) => {
    switch (sort) {
      case "created_asc":
        return a.createdAt.localeCompare(b.createdAt);
      case "title_asc":
        return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
      case "created_desc":
      default:
        return b.createdAt.localeCompare(a.createdAt);
    }
  });

  const total = sorted.length;
  return { notes: sorted.slice(0, limit), total };
}

export async function getNote(
  kv: KVNamespace,
  owner: NoteOwner,
  id: string,
): Promise<NoteRecord | null> {
  const raw = await kv.get(noteKvKey(owner.orgId, owner.userId, id), "json");
  if (raw === null) return null;
  const parsed = NoteRecordSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export async function createNote(
  kv: KVNamespace,
  owner: NoteOwner,
  title: string,
  body: string,
): Promise<NoteRecord> {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const record: NoteRecord = {
    id,
    title,
    body,
    createdAt: now,
    updatedAt: now,
  };
  await kv.put(noteKvKey(owner.orgId, owner.userId, id), JSON.stringify(record));
  return record;
}

export async function deleteNote(
  kv: KVNamespace,
  owner: NoteOwner,
  id: string,
): Promise<boolean> {
  const key = noteKvKey(owner.orgId, owner.userId, id);
  const existing = await kv.get(key);
  if (existing === null) return false;
  await kv.delete(key);
  return true;
}