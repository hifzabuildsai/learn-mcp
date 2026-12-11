import {
  SkillsExtension,
  skillEntry,
  type Skill,
  type SkillSource,
} from "@modelcontextprotocol/server/ext/skills";
import type { McpServer } from "@modelcontextprotocol/server";

import { type CompanyPlaybook, playbookMarkdown } from "./playbook.js";

import sharedSkillMd from "../skills/monthly-sales-review/SKILL.md";
import sharedToolsMd from "../skills/monthly-sales-review/references/tools.md";

export const SHARED_SKILL_URI = "skill://monthly-sales-review/SKILL.md";
export const SHARED_TOOLS_URI = "skill://monthly-sales-review/references/tools.md";
export const PLAYBOOK_SKILL_URI = "skill://company-playbook/SKILL.md";

/** Caller-specific lists and files must never sit in a public cache. */
export const SKILLS_CACHE_HINT = { ttlMs: 0, cacheScope: "private" as const };

const SHARED_FILES: Record<string, string> = {
  "SKILL.md": sharedSkillMd,
  "references/tools.md": sharedToolsMd,
};

export async function sharedSkillEntry(): Promise<Skill> {
  return skillEntry("monthly-sales-review", SHARED_FILES);
}

export async function playbookSkillEntry(playbook: CompanyPlaybook): Promise<Skill> {
  return skillEntry("company-playbook", { "SKILL.md": playbookMarkdown(playbook) });
}

export type SkillFileBody = { text: string; mimeType: string };

export async function catalogForPlaybook(playbook: CompanyPlaybook): Promise<{
  skills: Skill[];
  files: Map<string, SkillFileBody>;
}> {
  const shared = await sharedSkillEntry();
  const playbookSkill = await playbookSkillEntry(playbook);
  const files = new Map<string, SkillFileBody>([
    [SHARED_SKILL_URI, { text: sharedSkillMd, mimeType: "text/markdown" }],
    [SHARED_TOOLS_URI, { text: sharedToolsMd, mimeType: "text/markdown" }],
    [PLAYBOOK_SKILL_URI, { text: playbookMarkdown(playbook), mimeType: "text/markdown" }],
  ]);
  return { skills: [shared, playbookSkill], files };
}

export function createSkillSource(loadPlaybook: () => Promise<CompanyPlaybook>): SkillSource {
  return {
    async list(_args, _ctx) {
      const { skills } = await catalogForPlaybook(await loadPlaybook());
      return { skills };
    },
    async get(uri, _ctx) {
      const { skills } = await catalogForPlaybook(await loadPlaybook());
      return skills.find((skill) => skill.uri === uri);
    },
    async read(uri, _ctx) {
      const { files } = await catalogForPlaybook(await loadPlaybook());
      return files.get(uri);
    },
    async listResources() {
      const { files } = await catalogForPlaybook(await loadPlaybook());
      return [...files.entries()].map(([uri]) => ({
        uri,
        name: uri.slice(uri.lastIndexOf("/") + 1),
        mimeType: "text/markdown",
      }));
    },
  };
}

export function attachStockroomSkills(
  server: McpServer,
  loadPlaybook: () => Promise<CompanyPlaybook>,
): void {
  const extension = new SkillsExtension({
    source: createSkillSource(loadPlaybook),
    baseUri: "skill://",
    cacheHint: SKILLS_CACHE_HINT,
    strict: true,
  });
  extension.attach(server);
}
