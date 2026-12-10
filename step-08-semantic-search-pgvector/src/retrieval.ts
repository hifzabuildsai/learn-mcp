/**
 * Cosine similarity = 1 - (embedding <=> query).
 * Below this, search_sales_policy returns no passages and abstained: true
 * so the model says the policies don't cover the question (book 19.15).
 * Tuned on evals/retrieval.json with the test embedder; re-tune with the
 * real model via `npm run eval:retrieval` (EMBEDDER unset).
 */
export const POLICY_SIMILARITY_THRESHOLD = 0.32;

export const SEARCH_POLICY_SQL = `
  SELECT
    d.title AS document,
    p.line,
    p.content,
    (1 - (p.embedding <=> $2::vector))::float8 AS similarity
  FROM sales.policy_passages p
  JOIN sales.policy_documents d
    ON d.org_id = p.org_id AND d.document_id = p.document_id
  WHERE p.org_id = $1
  ORDER BY p.embedding <=> $2::vector
  LIMIT 3
`;

export const SEARCH_PRODUCTS_SQL = `
  SELECT
    product_id::text AS product_id,
    name,
    description,
    (1 - (description_embedding <=> $2::vector))::float8 AS similarity
  FROM sales.products
  WHERE org_id = $1
    AND description_embedding IS NOT NULL
  ORDER BY description_embedding <=> $2::vector
  LIMIT 5
`;

export const SELECT_DOCUMENT_BY_TITLE_SQL = `
  SELECT document_id::text AS document_id
  FROM sales.policy_documents
  WHERE org_id = $1 AND title = $2
`;

export const INSERT_DOCUMENT_SQL = `
  INSERT INTO sales.policy_documents (org_id, document_id, title)
  VALUES ($1, $2, $3)
`;

export const DELETE_DOCUMENT_SQL = `
  DELETE FROM sales.policy_documents
  WHERE org_id = $1 AND document_id = $2
`;

export const INSERT_PASSAGE_SQL = `
  INSERT INTO sales.policy_passages (org_id, passage_id, document_id, line, content, embedding)
  VALUES ($1, $2, $3, $4, $5, $6::vector)
`;

export type CitedPassage = {
  document: string;
  line: number;
  content: string;
  similarity: number;
};

export type PolicySearchResult =
  | { abstained: false; passages: CitedPassage[] }
  | { abstained: true; passages: []; reason: string };

const ABSTAIN_REASON =
  "The company's sales policies do not cover this question. Say so plainly; do not guess or cite a nearby rule.";

export function splitRules(text: string): { line: number; content: string }[] {
  const rules: { line: number; content: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const match = line.match(/^(\d+)\.\s+(.+)$/);
    if (!match) continue;
    rules.push({ line: Number(match[1]), content: line });
  }
  return rules;
}

export function decidePolicyHits(rows: CitedPassage[]): PolicySearchResult {
  const passages = rows.filter((row) => row.similarity >= POLICY_SIMILARITY_THRESHOLD);
  if (passages.length === 0) {
    return { abstained: true, passages: [], reason: ABSTAIN_REASON };
  }
  return { abstained: false, passages };
}
