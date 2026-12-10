import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const skillsSrc = readFileSync(join(root, "src", "skills.ts"), "utf8");
const playbookSrc = readFileSync(join(root, "src", "playbook.ts"), "utf8");
const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");

describe("skills never take a company id and never cache a playbook as public", () => {
  it("builds the playbook from requireTenant + forTenant, not from skill URI path segments", () => {
    expect(indexSrc).toMatch(/attachStockroomSkills\(server/);
    expect(indexSrc).toMatch(/requireTenant\(\)/);
    expect(indexSrc).toMatch(/readPlaybook\(client, tenant\.orgId\)/);
    expect(skillsSrc).toMatch(/skill:\/\/company-playbook\/SKILL.md/);
    expect(skillsSrc).not.toMatch(/skill:\/\/org\//);
  });

  it("filters playbook SQL by org_id = $1", () => {
    expect(playbookSrc).toMatch(/WHERE org_id = \$1/);
    expect(playbookSrc).toMatch(/INSERT INTO sales\.company_playbook \(org_id/);
  });

  it("does not add an org_id argument to update_company_playbook", () => {
    const block = indexSrc.slice(
      indexSrc.indexOf("update_company_playbook"),
      indexSrc.indexOf("invite_member"),
    );
    expect(block).not.toMatch(/\borg_id\s*:/);
    expect(block).not.toMatch(/\borgId\s*:/);
  });
});
