import { requireMcpAuth } from "@better-auth/mcp";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

import { createAuth } from "./auth.js";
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
import { rawOAuthQueryFromRequestUrl } from "./oauth-query.js";
import { consentHtml, signInHtml } from "./pages.js";
import {
  isAdmin,
  requireTenant,
  resolveTenant,
  runWithTenant,
  type Tenant,
} from "./tenant.js";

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

const listCompanyMembersOutputSchema = z.object({
  members: z.array(
    z.object({
      userId: z.string(),
      email: z.string().nullable(),
      name: z.string().nullable(),
      role: z.string(),
    }),
  ),
});

function kv(): KVNamespace {
  return env.NOTES;
}

function ownerFromTenant(tenant: Tenant) {
  return { orgId: tenant.orgId, userId: tenant.userId };
}

let resourcesListChanged: () => void = () => {};

function forbidden(message: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true as const,
  };
}

function createServer() {
  const server = new McpServer({
    name: "learn-mcp-step-04",
    version: "0.0.1",
  });

  server.registerResource(
    "note",
    new ResourceTemplate("note://{id}", {
      list: async () => {
        const tenant = requireTenant();
        const { notes } = await listNotes(kv(), ownerFromTenant(tenant), "created_desc", 100);
        return {
          resources: notes.map((note) => ({
            uri: noteResourceUri(note.id),
            name: note.title,
            description: `Your Stockroom note (created ${note.createdAt})`,
            mimeType: "text/plain",
          })),
        };
      },
    }),
    {
      title: "Account note",
      description:
        "Read-only text of one of *your* sales notes. Other users' note:// URIs are not readable.",
      mimeType: "text/plain",
    },
    async (uri, { id }) => {
      const tenant = requireTenant();
      const parsedId = z.string().regex(NOTE_ID_PATTERN).safeParse(id);
      if (!parsedId.success) {
        throw new Error(`Invalid note id in ${uri.href}.`);
      }
      const note = await getNote(kv(), ownerFromTenant(tenant), parsedId.data);
      if (note === null) {
        throw new Error(
          `No note at ${uri.href} for the signed-in user. Call list_notes, then attach a current note:// URI.`,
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
      description: "Start a summary of the signed-in user's Stockroom notes.",
      argsSchema: z.object({
        tag: z
          .string()
          .max(80)
          .optional()
          .describe("Optional topic to focus the summary"),
      }),
    },
    ({ tag }) => {
      const focusLine = tag?.trim()
        ? `Focus on notes that mention "${tag.trim()}" in the title or body.`
        : "Summarize all of my notes (most recent first).";
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: [
                "Prepare a concise summary of my Stockroom account notes.",
                "Use list_notes, get_note, and resources/read on note://{id} for *my* notes only.",
                focusLine,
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
        "List the signed-in user's Stockroom account notes. Returns titles and ids, not full bodies. Never reads another person's notes.",
      inputSchema: z.object({
        sort: z
          .enum(["created_desc", "created_asc", "title_asc"])
          .default("created_desc")
          .describe("How to order results"),
        limit: z.number().int().min(1).max(100).default(50).describe("Max notes to return"),
      }),
      outputSchema: listNotesOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ sort, limit }) => {
      const tenant = requireTenant();
      const { notes, total } = await listNotes(kv(), ownerFromTenant(tenant), sort, limit);
      const structuredContent = { notes, total, returned: notes.length };
      const text =
        total === 0
          ? "You have no notes yet. Use create_note to add one."
          : `Showing ${notes.length} of ${total} of your note(s).`;
      return { content: [{ type: "text", text }], structuredContent };
    },
  );

  server.registerTool(
    "get_note",
    {
      title: "Get note",
      description:
        "Fetch one of the signed-in user's notes by id. If you only have a title, call list_notes first. A missing note means it is not yours or the id is wrong — never guess another user's id.",
      inputSchema: z.object({
        id: noteIdSchema.describe("Note id from list_notes or create_note"),
      }),
      outputSchema: getNoteOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const tenant = requireTenant();
      const note = await getNote(kv(), ownerFromTenant(tenant), id);
      if (note === null) {
        return {
          content: [
            {
              type: "text",
              text: `No note found with id "${id}" for the signed-in user. Call list_notes to see your ids.`,
            },
          ],
          isError: true,
        };
      }
      return {
        content: [
          {
            type: "text",
            text: `${note.title}: ${note.body.slice(0, 200)}${note.body.length > 200 ? "…" : ""}`,
          },
        ],
        structuredContent: { note },
      };
    },
  );

  server.registerTool(
    "create_note",
    {
      title: "Create note",
      description:
        "Add a new account note owned by the signed-in user in their current company. Does not take a user or company id.",
      inputSchema: z.object({
        title: z.string().min(1).max(120).describe("Short label for the note"),
        body: z.string().min(1).max(8_000).describe("Full note text"),
      }),
      outputSchema: createNoteOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ title, body }) => {
      const tenant = requireTenant();
      const note = await createNote(kv(), ownerFromTenant(tenant), title, body);
      resourcesListChanged();
      return {
        content: [
          {
            type: "text",
            text: `Created note "${note.title}" (id ${note.id}, resource ${noteResourceUri(note.id)}).`,
          },
        ],
        structuredContent: { note },
      };
    },
  );

  server.registerTool(
    "delete_note",
    {
      title: "Delete note",
      description:
        "Permanently delete one of the signed-in user's notes by id. Cannot delete another person's note.",
      inputSchema: z.object({
        id: noteIdSchema.describe("Note id to delete"),
      }),
      outputSchema: deleteNoteOutputSchema,
      annotations: { destructiveHint: true, readOnlyHint: false },
    },
    async ({ id }) => {
      const tenant = requireTenant();
      const deleted = await deleteNote(kv(), ownerFromTenant(tenant), id);
      if (!deleted) {
        return {
          content: [
            {
              type: "text",
              text: `No note found with id "${id}" for the signed-in user. Call list_notes to see which notes you can delete.`,
            },
          ],
          isError: true,
        };
      }
      resourcesListChanged();
      return {
        content: [{ type: "text", text: `Deleted note ${id} (${noteResourceUri(id)}).` }],
        structuredContent: { id, deleted: true as const },
      };
    },
  );

  server.registerTool(
    "list_company_members",
    {
      title: "List company members",
      description:
        "List people in the signed-in user's company (email, name, role). Admin or owner only. Members receive a 403-style error. Does not take a company id — the company comes from the token.",
      inputSchema: z.object({}),
      outputSchema: listCompanyMembersOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      const tenant = requireTenant();
      if (!isAdmin(tenant)) {
        return forbidden(
          "Forbidden (403): list_company_members is for company admins. Ask an admin, or use list_notes for your own notes.",
        );
      }

      const result = await env.AUTH.prepare(
        `SELECT m.userId as userId, m.role as role, u.email as email, u.name as name
         FROM member m
         JOIN user u ON u.id = m.userId
         WHERE m.organizationId = ?
         ORDER BY m.role, u.email`,
      )
        .bind(tenant.orgId)
        .all<{ userId: string; role: string; email: string | null; name: string | null }>();

      const members = result.results ?? [];
      const structuredContent = { members };
      return {
        content: [
          {
            type: "text",
            text: `Company has ${members.length} member(s).`,
          },
        ],
        structuredContent,
      };
    },
  );

  return server;
}

const mcpHandler = createMcpHandler(createServer, { route: "/mcp", legacy: "reject" });
resourcesListChanged = () => {
  mcpHandler.notify.resourcesChanged();
};

function html(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function jsonError(status: number, message: string, wwwAuthenticate?: string): Response {
  const headers = new Headers({ "content-type": "application/json" });
  if (wwwAuthenticate) headers.set("WWW-Authenticate", wwwAuthenticate);
  return new Response(JSON.stringify({ error: message }), { status, headers });
}

export default {
  async fetch(request: Request, workerEnv: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const auth = createAuth({
      AUTH: workerEnv.AUTH,
      BETTER_AUTH_SECRET: workerEnv.BETTER_AUTH_SECRET,
      BETTER_AUTH_URL: workerEnv.BETTER_AUTH_URL,
    });
    const resource = new URL("/mcp", workerEnv.BETTER_AUTH_URL.replace(/\/$/, "")).href;

    if (url.pathname.startsWith("/.well-known/") || url.pathname.startsWith("/api/auth")) {
      return auth.handler(request);
    }

    if (url.pathname === "/sign-in") {
      return html(signInHtml(rawOAuthQueryFromRequestUrl(request.url)));
    }

    if (url.pathname === "/consent") {
      const oauthQuery = rawOAuthQueryFromRequestUrl(request.url);
      const query = new URLSearchParams(oauthQuery);
      return html(
        consentHtml(query.get("client_id") ?? "", query.get("scope") ?? "", oauthQuery),
      );
    }

    if (url.pathname === "/mcp") {
      const protectedHandler = requireMcpAuth(
        auth,
        async (mcpRequest, claims) => {
          const tenantOrError = await resolveTenant(workerEnv.AUTH, {
            sub: claims.sub,
            org_id: (claims as { org_id?: unknown }).org_id,
          });
          if ("error" in tenantOrError) {
            return jsonError(tenantOrError.status, tenantOrError.error);
          }
          return runWithTenant(tenantOrError, () => mcpHandler(mcpRequest, workerEnv, ctx));
        },
        { resource },
      );
      return protectedHandler(request);
    }

    return new Response("Not found", { status: 404 });
  },
};