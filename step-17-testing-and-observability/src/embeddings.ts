export const EMBEDDING_MODEL = "@cf/baai/bge-m3";
export const EMBEDDING_DIMS = 1024;

export class EmbeddingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmbeddingError";
  }
}

export function assertEmbedding(vector: number[], label = "embedding"): number[] {
  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMS) {
    throw new EmbeddingError(
      `${label} must have ${EMBEDDING_DIMS} numbers (got ${Array.isArray(vector) ? vector.length : typeof vector}). The column is vector(1024) for ${EMBEDDING_MODEL}.`,
    );
  }
  if (vector.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
    throw new EmbeddingError(`${label} contains a non-finite number.`);
  }
  return vector;
}

/**
 * Deterministic stand-in for bge-m3. Same text → same 1,024-d vector.
 * Selected with EMBEDDER=test so unit tests and CI need no network.
 * Not comparable to real bge-m3 vectors — never mix the two in one table.
 */
export function testEmbed(text: string): number[] {
  const vec = new Float64Array(EMBEDDING_DIMS);
  const tokens = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  for (const token of tokens) {
    if (token.length < 2) continue;
    let h = 2166136261;
    for (let i = 0; i < token.length; i++) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    for (let k = 0; k < 6; k++) {
      const idx = Math.abs(h + k * 2654435761) % EMBEDDING_DIMS;
      vec[idx] += 1 / (1 + k);
      h = Math.imul(h ^ k, 2246822519);
    }
  }
  let norm = 0;
  for (const n of vec) norm += n * n;
  norm = Math.sqrt(norm) || 1;
  return assertEmbedding(Array.from(vec, (n) => n / norm), "testEmbed");
}

export function useTestEmbedder(): boolean {
  return process.env.EMBEDDER === "test";
}

type WorkersAi = {
  run: (model: string, input: { text: string[] }) => Promise<unknown>;
};

function vectorFromWorkersAi(result: unknown): number[] {
  if (Array.isArray(result) && typeof result[0] === "number") {
    return result as number[];
  }
  if (result && typeof result === "object") {
    const obj = result as Record<string, unknown>;
    const data = obj.data ?? obj.response;
    if (Array.isArray(data) && Array.isArray(data[0])) {
      return data[0] as number[];
    }
    if (Array.isArray(data) && typeof data[0] === "number") {
      return data as number[];
    }
  }
  throw new EmbeddingError(`Unexpected ${EMBEDDING_MODEL} response shape.`);
}

export async function embedText(text: string, ai?: WorkersAi): Promise<number[]> {
  const trimmed = text.trim();
  if (!trimmed) throw new EmbeddingError("Cannot embed empty text.");
  if (useTestEmbedder() || !ai) {
    return testEmbed(trimmed);
  }
  const result = await ai.run(EMBEDDING_MODEL, { text: [trimmed] });
  return assertEmbedding(vectorFromWorkersAi(result), EMBEDDING_MODEL);
}

export function vectorLiteral(values: number[]): string {
  assertEmbedding(values);
  return `[${values.join(",")}]`;
}
