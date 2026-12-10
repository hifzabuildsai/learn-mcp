import { describe, expect, it } from "vitest";

/**
 * Lesson 19.12 planted bugs, then removed from production code.
 * This file records which check catches which bug so NOTES.md can point here.
 *
 * 1. Policy WITH CHECK (true)
 *    A second INSERT policy (or a WITH CHECK of true) lets company B write a
 *    row with company A's org_id. The data matrix write probe inserts as B
 *    with A's org_id and must fail. A query grep cannot see policy SQL.
 *
 * 2. A query outside forTenant
 *    The helper never ran, so app.tenant_id is unset. Forced RLS then hides
 *    every row, including the caller's. The matrix's "own company sees own
 *    rows" probe fails, and the static check that index.ts never builds a
 *    Client of its own fails too.
 *
 * 3. A tool query with no org_id in WHERE
 *    Forced RLS still hides the other company's rows, so the matrix stays
 *    green. Only a check of the queries themselves (queries-have-org-id.test)
 *    fails. That is the bug a data matrix cannot catch.
 */
describe("planted bugs vs the checks that catch them", () => {
  it("documents the three bugs and which check is responsible", () => {
    const mapping = {
      withCheckTrue: "data matrix write probe (rls.integration.test.ts)",
      queryOutsideForTenant: "data matrix own-rows probe + index.ts forTenant grep",
      missingOrgIdWhere: "queries-have-org-id.test.ts (matrix cannot catch this)",
    };
    expect(mapping.missingOrgIdWhere).toMatch(/cannot catch/);
    expect(mapping.withCheckTrue).toMatch(/write probe/);
    expect(mapping.queryOutsideForTenant).toMatch(/forTenant/);
  });
});
