import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

import {
  NOTE_ID_PATTERN,
  NoteRecordSchema,
  NoteSummarySchema,
  createNote,
  deleteNote,
  getNote,
  listNotes,
} from "./notes-store.js";

const noteIdSchema = z
  .string()
  .regex(NOTE_ID_PATTERN, "Must be a UUID note id returned by list_notes or create_note");

const listNotesOutputSchema = z.object({
  notes: z.array(NoteSummarySchema),
  total: z.number().int().nonnegative(),
  returned: z.number().int().nonnegative(),
});

const getNoteOutputSchema = z.object({
  note: NoteRecordSchema,
});

const createNoteOutputSchema = z.object({
  note: NoteRecordSchema,
});

const deleteNoteOutputSchema = z.object({
  id: z.string().uuid(),
  deleted: z.literal(true),
});

function kv(): KVNamespace {
  return env.NOTES;
}

function createServer() {
  const server = new McpServer({
    name: "learn-mcp-step-02",
    version: "0.0.1",
  });

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "List Stockroom account notes (short sales-call reminders). Returns titles and ids, not full bodies. Use when the user wants to see what notes exist, browse titles, or find an id before get_note. Does not create, update, or delete—use create_note or delete_note for those.",
      inputSchema: z.object({
        sort: z
          .enum(["created_desc", "created_asc", "title_asc"])
          .default("created_desc")
          .describe("How to order results: newest first, oldest first, or by title A–Z"),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(50)
          .describe("Maximum number of notes to return (1–100)"),
      }),
      outputSchema: listNotesOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ sort, limit }) => {
      const { notes, total } = await listNotes(kv(), sort, limit);
      const structuredContent = {
        notes,
        total,
        returned: notes.length,
      };
      const text =
        total === 0
          ? "No notes yet. Use create_note to add one."
          : `Showing ${notes.length} of ${total} note(s).`;
      return {
        content: [{ type: "text", text }],
        structuredContent,
      };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Get note",
      description:
        "Fetch one note by id, including full body text. Use when the user asks to read or open a specific note. If you only have a title, call list_notes first to find the id. Does not list all notes—use list_notes for that.",
      inputSchema: z.object({
        id: noteIdSchema.describe("Note id from list_notes or create_note"),
      }),
      outputSchema: getNoteOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const note = await getNote(kv(), id);
      if (note === null) {
        return {
          content: [
            {
              type: "text",
              text: `No note found with id "${id}". Call list_notes to see valid ids, or create_note to add a new note.`,
            },
          ],
          isError: true,
        };
      }
      const structuredContent = { note };
      return {
        content: [
          {
            type: "text",
            text: `${note.title}: ${note.body.slice(0, 200)}${note.body.length > 200 ? "…" : ""}`,
          },
        ],
        structuredContent,
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create note",
      description:
        "Add a new account note with a title and body (for example a follow-up after a sales call). Use when the user wants to save new information. Does not change existing notes—use delete_note to remove one.",
      inputSchema: z.object({
        title: z.string().min(1).max(120).describe("Short label for the note"),
        body: z
          .string()
          .min(1)
          .max(8_000)
          .describe("Full note text (what happened, next steps, contact details)"),
      }),
      outputSchema: createNoteOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ title, body }) => {
      const note = await createNote(kv(), title, body);
      const structuredContent = { note };
      return {
        content: [
          {
            type: "text",
            text: `Created note "${note.title}" (id ${note.id}).`,
          },
        ],
        structuredContent,
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete note",
      description:
        "Permanently delete one note by id. Use only when the user clearly wants to remove a note. Does not list or read notes—use list_notes or get_note first to confirm the id.",
      inputSchema: z.object({
        id: noteIdSchema.describe("Note id to delete"),
      }),
      outputSchema: deleteNoteOutputSchema,
      annotations: { destructiveHint: true, readOnlyHint: false },
    },
    async ({ id }) => {
      const deleted = await deleteNote(kv(), id);
      if (!deleted) {
        return {
          content: [
            {
              type: "text",
              text: `No note found with id "${id}" to delete. Call list_notes to see which notes exist.`,
            },
          ],
          isError: true,
        };
      }
      const structuredContent = { id, deleted: true as const };
      return {
        content: [{ type: "text", text: `Deleted note ${id}.` }],
        structuredContent,
      };
    },
  );

  return server;
}

const handler = createMcpHandler(createServer, { route: "/mcp" });

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return handler(request, env, ctx);
  },
};