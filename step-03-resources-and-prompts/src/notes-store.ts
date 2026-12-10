import { z } from "zod";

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

const INDEX_KEY = "notes:index";

function noteKey(id: string): string {
  return `note:${id}`;
}

async function readIndex(kv: KVNamespace): Promise<string[]> {
  const raw = await kv.get(INDEX_KEY, "json");
  if (raw === null) return [];
  const parsed = z.array(z.string().uuid()).safeParse(raw);
  return parsed.success ? parsed.data : [];
}

async function writeIndex(kv: KVNamespace, ids: string[]): Promise<void> {
  await kv.put(INDEX_KEY, JSON.stringify(ids));
}

export type ListSort = "created_desc" | "created_asc" | "title_asc";

export async function listNotes(
  kv: KVNamespace,
  sort: ListSort,
  limit: number,
): Promise<{ notes: NoteSummary[]; total: number }> {
  const ids = await readIndex(kv);
  const summaries: NoteSummary[] = [];

  for (const id of ids) {
    const raw = await kv.get(noteKey(id), "json");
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
  const notes = sorted.slice(0, limit);
  return { notes, total };
}

export async function getNote(kv: KVNamespace, id: string): Promise<NoteRecord | null> {
  const raw = await kv.get(noteKey(id), "json");
  if (raw === null) return null;
  const parsed = NoteRecordSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export async function createNote(
  kv: KVNamespace,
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
  await kv.put(noteKey(id), JSON.stringify(record));
  const ids = await readIndex(kv);
  ids.push(id);
  await writeIndex(kv, ids);
  return record;
}

export async function deleteNote(kv: KVNamespace, id: string): Promise<boolean> {
  const existing = await kv.get(noteKey(id));
  if (existing === null) return false;
  await kv.delete(noteKey(id));
  const ids = await readIndex(kv);
  const next = ids.filter((entry) => entry !== id);
  await writeIndex(kv, next);
  return true;
}