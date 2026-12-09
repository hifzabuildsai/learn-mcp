import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function createServer() {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "0.0.1",
  });

  server.registerTool(
    "greet",
    {
      description:
        "Return a friendly greeting for a given person. Use when the user wants to be welcomed or says hello to someone by name.",
      inputSchema: z.object({
        name: z.string().min(1).max(200).describe("Person to greet"),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ name }) => ({
      content: [{ type: "text", text: `Hello, ${name}! Welcome to Stockroom.` }],
    }),
  );

  server.registerTool(
    "get_time",
    {
      description:
        "Return the current date and time in an optional IANA timezone (for example Asia/Karachi or America/New_York). Use when the user asks what time it is, including in a specific city or region.",
      inputSchema: z.object({
        timezone: z
          .string()
          .optional()
          .describe("IANA timezone identifier; defaults to UTC when omitted"),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ timezone }) => {
      const tz = timezone ?? "UTC";
      try {
        const formatted = new Intl.DateTimeFormat("en-GB", {
          dateStyle: "full",
          timeStyle: "long",
          timeZone: tz,
        }).format(new Date());
        return { content: [{ type: "text", text: `${formatted} (${tz})` }] };
      } catch {
        return {
          content: [{ type: "text", text: `Invalid timezone: "${tz}". Use an IANA name like Asia/Karachi.` }],
          isError: true,
        };
      }
    },
  );

  return server;
}

const handler = createMcpHandler(createServer, { route: "/mcp" });

export default {
  fetch(request: Request, env: unknown, ctx: ExecutionContext) {
    return handler(request, env, ctx);
  },
};