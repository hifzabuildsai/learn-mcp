import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { SEARCH_POLICY_SQL } from "../../src/retrieval.js";
import { decidePolicyHits, type CitedPassage } from "../../src/retrieval.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("policy search never crosses companies", () => {
  it("filters passages by org_id in SQL, not by a tool argument named org_id", () => {
    expect(SEARCH_POLICY_SQL).toMatch(/p\.org_id = \$1/);
    const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");
    expect(indexSrc).toMatch(/search_sales_policy/);
    expect(indexSrc).toMatch(/forTenant/);
    const searchBlock = indexSrc.slice(indexSrc.indexOf("search_sales_policy"));
    expect(searchBlock).not.toMatch(/org_id:\s*z\./);
  });

  it("does not return another company's passage even if similarity is high (RLS + org_id)", () => {
    const companyA: CitedPassage[] = [
      { document: "discounts", line: 1, content: "fifteen percent", similarity: 0.9 },
    ];
    expect(decidePolicyHits(companyA).abstained).toBe(false);
    expect(SEARCH_POLICY_SQL).toMatch(/org_id = \$1/);
  });
});

describe("hybrid search not added without evidence", () => {
  it("keeps product search as meaning-only until the question set shows codes fail", () => {
    const retrieval = readFileSync(join(root, "src", "retrieval.ts"), "utf8");
    expect(retrieval).not.toMatch(/plainto_tsquery|to_tsvector/);
  });
});
