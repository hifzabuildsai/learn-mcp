import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

import { noteResourceUri } from "./note-uri.js";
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

let resourcesListChanged: () => void = () => {};

function createServer() {
  const server = new McpServer({
    name: "learn-mcp-step-03",
    version: "0.0.1",
  });

  server.registerResource(
    "note",
    new ResourceTemplate("note://{id}", {
      list: async () => {
        const { notes } = await listNotes(kv(), "created_desc", 100);
        return {
          resources: notes.map((note) => ({
            uri: noteResourceUri(note.id),
            name: note.title,
            description: `Stockroom account note (created ${note.createdAt})`,
            mimeType: "text/plain",
          })),
        };
      },
    }),
    {
      title: "Account note",
      description:
        "Read-only text of one sales note. The user or host attaches note:// resources to the chat; the model does not auto-fetch them.",
      mimeType: "text/plain",
    },
    async (uri, { id }) => {
      const parsedId = z.string().regex(NOTE_ID_PATTERN).safeParse(id);
      if (!parsedId.success) {
        throw new Error(`Invalid note id in ${uri.href}. Use resources/list or list_notes to find valid note:// URIs.`);
      }
      const note = await getNote(kv(), parsedId.data);
      if (note === null) {
        throw new Error(
          `No note at ${uri.href}. The list may be stale—call resources/list or list_notes, then attach a current note:// URI.`,
        );
      }
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/plain",
            text: `${note.title}\n\n${note.body}`,
          },
        ],
      };
    },
  );

  server.registerPrompt(
    "summarize_notes",
    {
      title: "Summarize my notes",
      description:
        "Start a summary of the user's Stockroom account notes. Optional topic narrows which notes matter. User-picked workflow—not auto-run by the server.",
      argsSchema: z.object({
        tag: z
          .string()
          .max(80)
          .optional()
          .describe("Optional topic or tag (for example a customer name or city) to focus the summary"),
      }),
    },
  ({ tag }) => {
    const focusLine = tag?.trim()
      ? `Focus on notes that mention "${tag.trim()}" in the title or body.`
      : "Summarize all available notes (most recent first).";
    return {
      messages: [
        {
          role: "user" as const,
          content: {
            type: "text" as const,
            text: [
              "Prepare a concise summary of my Stockroom account notes for my manager.",
              "",
              "How to gather context:",
              "1. Call the list_notes tool to see note ids and titles.",
              "2. For any note I may have attached, read its note://{id} resource with resources/read, or use get_note with the same id.",
              "3. Use create_note only if I ask to save something new—not for this summary.",
              "",
              focusLine,
              "",
              "Output: short bullets—key accounts, promised follow-ups, dates, and risks. If there are no notes, say so and suggest create_note.",
            ].join("\n"),
          },
        },
      ],
    };
  },
  );

  server.registerTool(
    "list_notes",
    {
      title: "List notes",
      description:
        "List Stockroom account notes (short sales-call reminders). Returns titles and ids, not full bodies. Use when the user wants to see what notes exist, browse titles, or find an id before get_note. Does not create, update, or delete—use create_note or delete_note for those. For attaching text to the chat, use note:// resources from resources/list instead of pulling every body.",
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
          : `Showing ${notes.length} of ${total} note(s). Each note is also available at note://{id} via resources/list.`;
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
        "Fetch one note by id, including full body text. Use when the user asks to read or open a specific note. If you only have a title, call list_notes first. For user-attached context, prefer resources/read on note://{id}.",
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
        "Add a new account note with a title and body (for example a follow-up after a sales call). Use when the user wants to save new information. Exposes a new note://{id} resource after creation.",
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
      resourcesListChanged();
      const structuredContent = { note };
      return {
        content: [
          {
            type: "text",
            text: `Created note "${note.title}" (id ${note.id}, resource ${noteResourceUri(note.id)}).`,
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
        "Permanently delete one note by id. Use only when the user clearly wants to remove a note. Removes the matching note://{id} resource from future resources/list results.",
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
      resourcesListChanged();
      const structuredContent = { id, deleted: true as const };
      return {
        content: [{ type: "text", text: `Deleted note ${id} (${noteResourceUri(id)}).` }],
        structuredContent,
      };
    },
  );

  return server;
}

const handler = createMcpHandler(createServer, { route: "/mcp" });
resourcesListChanged = () => {
  handler.notify.resourcesChanged();
};

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return handler(request, env, ctx);
  },
};