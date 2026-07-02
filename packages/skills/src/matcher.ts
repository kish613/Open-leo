export interface QueryMatcher {
  /** Stable cluster key for counting repeats (order- and duplicate-independent). */
  signature(query: string): string;
  /** Token-set similarity in [0,1] for retrieval matching. */
  similarity(a: string, b: string): number;
}

const STOPWORDS = new Set([
  "the", "a", "an", "of", "to", "is", "are", "how", "what", "many", "much", "do", "does",
  "i", "you", "please", "can", "could", "would", "in", "on", "for", "and", "or", "my", "me",
]);

function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 0 && !STOPWORDS.has(t));
}

export function createDefaultMatcher(): QueryMatcher {
  return {
    signature(query) {
      return Array.from(new Set(tokenize(query))).sort().join(" ");
    },
    similarity(a, b) {
      const A = new Set(tokenize(a));
      const B = new Set(tokenize(b));
      if (A.size === 0 || B.size === 0) return 0;
      let inter = 0;
      for (const t of A) if (B.has(t)) inter += 1;
      const union = A.size + B.size - inter;
      return union === 0 ? 0 : inter / union;
    },
  };
}
