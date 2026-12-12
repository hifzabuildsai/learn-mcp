/**
 * Choice-only eval: read tools/list from the staging MCP server, then ask the
 * Claude API which tool it would call for each prompt in evals/prompts.json.
 * It never executes tools (no writes). Needs ANTHROPIC_API_KEY, EVAL_MCP_URL
 * and EVAL_ACCESS_TOKEN in .dev.vars. Costs a little per run.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { loadDevVars } from "./load-dev-vars.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
loadDevVars(root);

const WRITE_TOOLS = new Set([
  "create_order",
  "add_to_draft",
  "clear_draft",
  "submit_draft",
  "bulk_import_orders",
  "generate_sales_report",
  "start_sales_report",
  "approve_report",
  "update_company_settings",
  "update_company_playbook",
  "invite_member",
  "remove_member",
  "add_policy_document",
]);

function fail(message) {
  console.error(message);
  process.exit(1);
}

const apiKey = process.env.ANTHROPIC_API_KEY;
const mcpUrl = process.env.EVAL_MCP_URL;
const accessToken = process.env.EVAL_ACCESS_TOKEN;

if (!apiKey) fail("ANTHROPIC_API_KEY is missing. Put it in .dev.vars, or skip this script and fill evals/results.md by hand.");
if (!mcpUrl) fail("EVAL_MCP_URL is missing (staging /mcp URL).");
if (!accessToken) fail("EVAL_ACCESS_TOKEN is missing. Reconnect the staging server and paste a current access token.");

const prompts = JSON.parse(readFileSync(join(root, "evals", "prompts.json"), "utf8"));
if (!Array.isArray(prompts) || prompts.length !== 30) {
  fail("evals/prompts.json must list exactly 30 cases.");
}

async function listTools() {
  const response = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  const text = await response.text();
  if (!response.ok) {
    fail(`tools/list failed (${response.status}). Check EVAL_MCP_URL and EVAL_ACCESS_TOKEN.\n${text.slice(0, 400)}`);
  }
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    const match = text.match(/data: ({.*})/);
    payload = match ? JSON.parse(match[1]) : null;
  }
  const tools = payload?.result?.tools;
  if (!Array.isArray(tools) || tools.length === 0) {
    fail("tools/list returned no tools.");
  }
  return tools;
}

function toAnthropicTools(mcpTools) {
  return mcpTools.map((tool) => ({
    name: tool.name,
    description: tool.description ?? "",
    input_schema: tool.inputSchema ?? { type: "object", properties: {} },
  }));
}

async function chooseTool(anthropicTools, prompt) {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.EVAL_MODEL || "claude-sonnet-4-5",
      max_tokens: 512,
      tools: anthropicTools,
      tool_choice: { type: "any" },
      messages: [{ role: "user", content: prompt }],
    }),
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body?.error?.message ?? `Claude API ${response.status}`);
  }
  const uses = (body.content ?? []).filter((block) => block.type === "tool_use");
  const first = uses[0];
  return {
    tool: first?.name ?? null,
    arguments: first?.input ?? null,
    stopReason: body.stop_reason ?? null,
  };
}

const mcpTools = await listTools();
const anthropicTools = toAnthropicTools(mcpTools);
const rows = [];

for (const test of prompts) {
  process.stdout.write(`${test.id} ${test.expectedTool} … `);
  try {
    const choice = await chooseTool(anthropicTools, test.prompt);
    const pass = choice.tool === test.expectedTool;
    if (WRITE_TOOLS.has(choice.tool ?? "")) {
      // Choice-only: we recorded the name, we did not call the tool.
    }
    rows.push({
      id: test.id,
      expectedTool: test.expectedTool,
      expectedWidget: test.expectedWidget,
      chosenTool: choice.tool,
      chosenArguments: choice.arguments,
      pass,
    });
    console.log(pass ? "pass" : `fail (chose ${choice.tool})`);
  } catch (error) {
    rows.push({
      id: test.id,
      expectedTool: test.expectedTool,
      expectedWidget: test.expectedWidget,
      chosenTool: null,
      chosenArguments: null,
      pass: false,
      error: error instanceof Error ? error.message : String(error),
    });
    console.log("error");
  }
}

const passed = rows.filter((row) => row.pass).length;
const out = {
  ranAt: new Date().toISOString(),
  mode: "choice-only",
  mcpUrl,
  passed,
  total: rows.length,
  rows,
};
writeFileSync(join(root, "evals", "choice-only.json"), `${JSON.stringify(out, null, 2)}\n`);
console.log(`\nChoice-only: ${passed} / ${rows.length}. Wrote evals/choice-only.json. Copy pass/fail into evals/results.md. No write tools were executed.`);
