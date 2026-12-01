import { getDb, getSetting } from "./db";

export interface SearchResultChunk {
  chunk_id: string;
  document_id: string;
  document_title: string;
  module_id: string | null;
  module_title: string | null;
  module_number: number | null;
  content: string;
  timestamp_info?: string;
  score: number;
}

const STOP_WORDS = new Set(
  (
    "a about above after again against all am an and any are as at be because been before being below between both but by " +
    "can could did do does doing down during each few for from further get got had has have having he her here hers herself " +
    "him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other " +
    "ought our ours ourselves out over own same she should so some such than that the their theirs them themselves then there " +
    "these they this those through to too under until up very was we were what when where which while who whom why will with " +
    "would you your yours yourself yourselves im ive id dont doesnt cant wont also like want need know tell please thanks hi hey"
  ).split(" ")
);

/** Very light English stemmer — enough to match "pricing"/"prices"/"priced" → "pric". */
function stem(word: string): string {
  if (word.length <= 3) return word;
  const rules: Array<[RegExp, string]> = [
    [/ies$/, "y"],
    [/(ss)es$/, "$1"],
    [/([^s])s$/, "$1"],
    [/ingly$/, ""],
    [/edly$/, ""],
    [/ing$/, ""],
    [/ed$/, ""],
    [/ation$/, "ate"],
    [/ment$/, ""],
    [/ness$/, ""],
    [/ly$/, ""],
    [/er$/, ""],
    [/e$/, ""],
  ];
  for (const [re, rep] of rules) {
    if (re.test(word)) {
      const out = word.replace(re, rep);
      if (out.length >= 3) return out;
    }
  }
  return word;
}

const SYNONYMS: Record<string, string[]> = {
  airbnb: ["str", "listing", "rental"],
  str: ["airbnb", "rental"],
  price: ["pricing", "rate", "nightly"],
  rate: ["price", "pricing"],
  guest: ["guests", "traveler"],
  review: ["reviews", "rating"],
  photo: ["photos", "pictures", "images"],
  clean: ["cleaning", "cleaner", "turnover"],
  turnover: ["cleaning"],
  cohost: ["co-host", "cohosting"],
  permit: ["license", "regulation"],
  arbitrage: ["rental", "lease"],
  occupancy: ["booked", "bookings"],
};

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9$%]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t))
    .map(stem);
}

function expandQuery(tokens: string[]): string[] {
  const out = [...tokens];
  for (const t of tokens) {
    for (const syn of SYNONYMS[t] || []) out.push(stem(syn));
  }
  return out;
}

interface IndexedDoc {
  chunk_id: string;
  document_id: string;
  document_title: string;
  module_id: string | null;
  module_title: string | null;
  module_number: number | null;
  content: string;
  timestamp_info?: string;
  termFreq: Map<string, number>;
  length: number;
}

interface SearchIndex {
  version: string;
  docs: IndexedDoc[];
  df: Map<string, number>;
  avgLen: number;
}

let cachedIndex: SearchIndex | null = null;

async function getIndex(): Promise<SearchIndex> {
  const version = await getSetting("kb_version", "0");
  if (cachedIndex && cachedIndex.version === version) return cachedIndex;

  const rows = await getDb().execute(`
    SELECT c.id AS chunk_id, c.document_id, c.module_id, c.content, c.timestamp_info, c.keywords,
           d.title AS document_title, m.title AS module_title, m.module_number
    FROM chunks c
    LEFT JOIN documents d ON d.id = c.document_id
    LEFT JOIN modules m ON m.id = c.module_id
  `);

  const docs: IndexedDoc[] = [];
  const df = new Map<string, number>();
  let total = 0;

  for (const r of rows.rows) {
    const content = String(r.content || "");
    const docTitle = String(r.document_title || "");
    const moduleTitle = r.module_title ? String(r.module_title) : null;
    // Titles + AI keyword hints are indexed alongside the content (weighted by repetition).
    const searchable = [content, docTitle, docTitle, moduleTitle || "", String(r.keywords || ""), String(r.keywords || "")].join(" ");
    const tokens = tokenize(searchable);
    const tf = new Map<string, number>();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of Array.from(tf.keys())) df.set(t, (df.get(t) || 0) + 1);
    total += tokens.length;

    docs.push({
      chunk_id: String(r.chunk_id),
      document_id: String(r.document_id),
      document_title: docTitle,
      module_id: r.module_id ? String(r.module_id) : null,
      module_title: moduleTitle,
      module_number: r.module_number !== null && r.module_number !== undefined ? Number(r.module_number) : null,
      content,
      timestamp_info: r.timestamp_info ? String(r.timestamp_info) : undefined,
      termFreq: tf,
      length: tokens.length,
    });
  }

  cachedIndex = { version, docs, df, avgLen: total / (docs.length || 1) };
  return cachedIndex;
}

function bm25(index: SearchIndex, query: string, rawQuery: string): Map<string, number> {
  const tokens = Array.from(new Set(expandQuery(tokenize(query))));
  const scores = new Map<string, number>();
  if (!tokens.length) return scores;
  const N = index.docs.length;
  const k1 = 1.2;
  const b = 0.75;
  const lower = rawQuery.toLowerCase();

  for (const doc of index.docs) {
    let score = 0;
    let matched = 0;
    for (const t of tokens) {
      const f = doc.termFreq.get(t) || 0;
      if (!f) continue;
      matched++;
      const n = index.df.get(t) || 0;
      const idf = Math.log((N - n + 0.5) / (n + 0.5) + 1);
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * doc.length) / index.avgLen)));
    }
    if (score <= 0) continue;
    score *= 1 + 0.15 * (matched / tokens.length); // reward covering more of the query
    if (doc.module_number !== null && new RegExp(`\\bmodule\\s*${doc.module_number}\\b`).test(lower)) score *= 1.6;
    else if (doc.module_title && lower.includes(doc.module_title.toLowerCase())) score *= 1.3;
    scores.set(doc.chunk_id, score);
  }
  return scores;
}

/**
 * Hybrid retrieval: runs BM25 for the original question, the standalone rewrite
 * and each AI-generated search query, then merges with Reciprocal Rank Fusion.
 * This is what lets "how do I stop getting bad reviews" find a lesson titled
 * "Guest Experience & 5-Star Ratings" even without shared words.
 */
export async function searchKnowledgeBase(queries: string[], topK = 6): Promise<SearchResultChunk[]> {
  const index = await getIndex();
  if (!index.docs.length) return [];

  const fused = new Map<string, number>();
  const best = new Map<string, number>();
  const unique = Array.from(new Set(queries.map((q) => q.trim()).filter(Boolean)));

  unique.forEach((q, qi) => {
    const scores = bm25(index, q, unique.join(" "));
    const ranked = Array.from(scores.entries()).sort((a, b) => b[1] - a[1]).slice(0, 25);
    const weight = qi === 0 ? 1.2 : 1; // the student's own words count a bit more
    ranked.forEach(([id, s], rank) => {
      fused.set(id, (fused.get(id) || 0) + weight / (60 + rank));
      best.set(id, Math.max(best.get(id) || 0, s));
    });
  });

  const byId = new Map(index.docs.map((d) => [d.chunk_id, d]));
  const results = Array.from(fused.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, topK)
    .map(([id, score]) => {
      const d = byId.get(id)!;
      return {
        chunk_id: d.chunk_id,
        document_id: d.document_id,
        document_title: d.document_title,
        module_id: d.module_id,
        module_title: d.module_title,
        module_number: d.module_number,
        content: d.content,
        timestamp_info: d.timestamp_info,
        score: best.get(id) || score,
      };
    });

  // Drop very weak tail matches relative to the best hit.
  const top = results[0]?.score || 0;
  return results.filter((r) => r.score >= top * 0.2);
}

export function moduleLabel(r: { module_number: number | null; module_title: string | null }): string | null {
  if (!r.module_title) return null;
  if (r.module_number === null || /^module\s*\d+/i.test(r.module_title)) return r.module_title;
  return `Module ${r.module_number}: ${r.module_title}`;
}
