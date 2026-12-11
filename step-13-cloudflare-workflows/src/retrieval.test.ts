import { describe, expect, it } from "vitest";

import { EMBEDDING_DIMS, assertEmbedding, testEmbed } from "./embeddings.js";
import { POLICY_BUNDLES } from "./policies.js";
import { decidePolicyHits, splitRules, type CitedPassage } from "./retrieval.js";

describe("test embedder", () => {
  it("always returns 1024 finite numbers", () => {
    const vector = testEmbed("fifteen percent discount for regular customers");
    expect(assertEmbedding(vector)).toHaveLength(EMBEDDING_DIMS);
  });

  it("is deterministic", () => {
    expect(testEmbed("returns opened items")).toEqual(testEmbed("returns opened items"));
  });
});

describe("one rule per passage", () => {
  it("splits numbered lines and ignores blank ones", () => {
    const rules = splitRules(POLICY_BUNDLES[0]?.documents[0]?.body ?? "");
    expect(rules).toHaveLength(3);
    expect(rules[0]?.line).toBe(1);
    expect(rules[0]?.content).toMatch(/^1\./);
  });
});

describe("cite or abstain", () => {
  it("keeps passages at or above the threshold", () => {
    const rows: CitedPassage[] = [
      { document: "discounts", line: 1, content: "fifteen percent", similarity: 0.61 },
      { document: "returns", line: 2, content: "opened", similarity: 0.2 },
    ];
    const decision = decidePolicyHits(rows);
    expect(decision.abstained).toBe(false);
    if (decision.abstained) return;
    expect(decision.passages).toHaveLength(1);
    expect(decision.passages[0]?.document).toBe("discounts");
  });

  it("abstains when nothing is close enough instead of returning the nearest wrong rule", () => {
    const rows: CitedPassage[] = [
      { document: "credit", line: 1, content: "net thirty", similarity: 0.12 },
    ];
    const decision = decidePolicyHits(rows);
    expect(decision.abstained).toBe(true);
    expect(decision.passages).toEqual([]);
  });
});

describe("two companies have different discount caps", () => {
  it("gives the demo org a higher cap than the strict org", () => {
    const demo = POLICY_BUNDLES[0]?.documents.find((d) => d.title === "discounts")?.body ?? "";
    const strict = POLICY_BUNDLES[1]?.documents.find((d) => d.title === "discounts")?.body ?? "";
    expect(demo).toMatch(/fifteen percent/);
    expect(strict).toMatch(/eight percent/);
    expect(demo).not.toMatch(/eight percent/);
  });
});
