import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "./demo-org.js";
import {
  catalogForPlaybook,
  createSkillSource,
  PLAYBOOK_SKILL_URI,
  SHARED_SKILL_URI,
  SKILLS_CACHE_HINT,
} from "./skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sharedMd = readFileSync(join(root, "skills", "monthly-sales-review", "SKILL.md"), "utf8");
const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");

function digestOf(uri: string, skills: { uri: string; resources: unknown }[]): string {
  const skill = skills.find((entry) => entry.uri === uri);
  const resources = skill?.resources;
  if (!Array.isArray(resources)) throw new Error(`missing resources for ${uri}`);
  const file = resources.find((entry) => (entry as { uri: string }).uri === uri) as { digest: string };
  return file.digest;
}

describe("shared monthly-sales-review skill", () => {
  it("is versioned next to the tools and names tools that still exist", () => {
    expect(sharedMd).toMatch(/^name: monthly-sales-review/m);
    expect(sharedMd).toMatch(/get_sales_summary/);
    expect(sharedMd).toMatch(/list_orders/);
    expect(indexSrc).toMatch(/"get_sales_summary"/);
    expect(indexSrc).toMatch(/"list_orders"/);
  });

  it("holds no company's data", () => {
    expect(sharedMd).not.toContain(DEMO_ORG_ID);
    expect(sharedMd).not.toMatch(/15%/);
    expect(sharedMd).toMatch(/no company's data/i);
  });

  it("is served from the Skills over MCP extension, not hand-rolled skills/list handlers", () => {
    expect(indexSrc).toMatch(/attachStockroomSkills/);
    const skillsSrc = readFileSync(join(root, "src", "skills.ts"), "utf8");
    expect(skillsSrc).toMatch(/@modelcontextprotocol\/server\/ext\/skills/);
    expect(skillsSrc).toMatch(/SkillsExtension/);
    expect(skillsSrc).not.toMatch(/skills\/list/);
  });
});

describe("per-company playbook isolation", () => {
  const companyA = {
    salesTargets: "Hit 15 percent growth",
    productTerms: "Net thirty",
    signOffSteps: "Owner signs",
  };
  const companyB = {
    salesTargets: "Cap discounts at eight percent",
    productTerms: "No opened returns",
    signOffSteps: "Two admins sign",
  };

  it("changes the playbook file digest when settings change so the client re-approves", async () => {
    const a = await catalogForPlaybook(companyA);
    const b = await catalogForPlaybook(companyB);
    expect(digestOf(SHARED_SKILL_URI, a.skills)).toBe(digestOf(SHARED_SKILL_URI, b.skills));
    expect(digestOf(PLAYBOOK_SKILL_URI, a.skills)).not.toBe(digestOf(PLAYBOOK_SKILL_URI, b.skills));
  });

  it("lists, gets and reads only the caller's playbook (skills/list, skills/get, resources/read)", async () => {
    const sourceA = createSkillSource(async () => companyA);
    const sourceB = createSkillSource(async () => companyB);

    const extra = {} as never;
    const listedA = await sourceA.list({}, extra);
    const listedB = await sourceB.list({}, extra);
    expect(listedA.skills.map((skill) => skill.uri).sort()).toEqual(
      listedB.skills.map((skill) => skill.uri).sort(),
    );

    const playbookA = await sourceA.get(PLAYBOOK_SKILL_URI, extra);
    const playbookB = await sourceB.get(PLAYBOOK_SKILL_URI, extra);
    expect(playbookA?.uri).toBe(PLAYBOOK_SKILL_URI);
    expect(playbookA).not.toEqual(playbookB);

    const readA = await sourceA.read(PLAYBOOK_SKILL_URI, extra);
    const readB = await sourceB.read(PLAYBOOK_SKILL_URI, extra);
    expect(readA && "text" in readA ? readA.text : "").toMatch(/Hit 15 percent growth/);
    expect(readA && "text" in readA ? readA.text : "").not.toMatch(/eight percent/);
    expect(readB && "text" in readB ? readB.text : "").toMatch(/eight percent/);
    expect(readB && "text" in readB ? readB.text : "").not.toMatch(/Hit 15 percent growth/);
  });

  it("marks caller-specific skill results private so a shared cache cannot leak a playbook", () => {
    expect(SKILLS_CACHE_HINT.cacheScope).toBe("private");
    const skillsSrc = readFileSync(join(root, "src", "skills.ts"), "utf8");
    expect(skillsSrc).toMatch(/cacheScope: "private"/);
  });
});

describe("update_company_playbook is admin-only", () => {
  it("gates the tool with isAdmin, like the other company-admin tools", () => {
    const block = indexSrc.slice(indexSrc.indexOf("update_company_playbook"));
    expect(block).toMatch(/isAdmin\(tenant\)/);
    expect(block).toMatch(/Forbidden \(403\)/);
  });
});
