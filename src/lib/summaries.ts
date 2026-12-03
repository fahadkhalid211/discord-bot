import { getDb } from "./db";
import { chatCompletion, MODELS, parseJsonLoose } from "./groq";

/**
 * Per-document summaries, used to answer "give me an overview of the course / of Module 3".
 * A search returns only a handful of passages, which can't cover a whole course; summaries can.
 *
 * Stored on the document row itself: replaceChunks() clears it whenever the content changes and
 * it is deleted together with the document, so a summary can never outlive its content.
 */

const MAX_SOURCE_CHARS = 12000; // text sent to the model per document (~3k tokens; long videos are sampled evenly)

// Backfilling hundreds of lessons must not use up the Groq quota that student answers need:
// one summary every SUMMARY_DELAY_SECONDS (default 20s ≈ 3/min), and a long pause on rate limits.
const DELAY_MS = Math.max(0, Number(process.env.SUMMARY_DELAY_SECONDS || 20)) * 1000;
const RATE_LIMIT_PAUSE_MS = 10 * 60 * 1000;

function sampleEvenly(chunks: string[], budget: number): string {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  if (total <= budget) return chunks.join("\n\n");
  // Take passages spread across the whole lesson (start, middle, end), not just the beginning.
  const out: string[] = [];
  let used = 0;
  const step = total / budget;
  for (let i = 0; i < chunks.length && used < budget; i += Math.max(1, Math.round(step))) {
    const piece = chunks[i].slice(0, Math.min(chunks[i].length, budget - used));
    out.push(piece);
    used += piece.length;
  }
  return out.join("\n\n[…]\n\n");
}

export async function summarizeDocument(documentId: string): Promise<boolean> {
  const db = getDb();
  const docRes = await db.execute({
    sql: `SELECT d.title, d.content_updated_at, m.module_number, m.title AS module_title
          FROM documents d LEFT JOIN modules m ON m.id = d.module_id WHERE d.id = ?`,
    args: [documentId],
  });
  const doc = docRes.rows[0];
  if (!doc) return false;
  const chunks = (
    await db.execute({ sql: "SELECT content FROM chunks WHERE document_id = ? ORDER BY rowid ASC", args: [documentId] })
  ).rows.map((r) => String(r.content || ""));
  const text = sampleEvenly(chunks, MAX_SOURCE_CHARS).trim();
  if (text.length < 40) {
    // Nothing meaningful to summarise (e.g. a near-empty file); store a marker so we don't retry forever.
    await db.execute({ sql: "UPDATE documents SET summary = ? WHERE id = ?", args: ["(no content to summarise)", documentId] });
    return true;
  }

  const lesson = [doc.module_title ? String(doc.module_title) : null, String(doc.title)].filter(Boolean).join(" — ");
  const { content } = await chatCompletion({
    models: MODELS.fast(),
    json: true,
    temperature: 0.2,
    maxTokens: 900,
    messages: [
      {
        role: "system",
        content:
          "You summarise one lesson of an Airbnb / short-term-rental coaching course so a mentor can give students an accurate course overview. " +
          "Use ONLY what the lesson text says; never add outside knowledge or guess what the lesson might cover. Be terse and concrete (numbers, steps, named methods). " +
          'Return JSON {"summary": "1-2 sentences: what this lesson teaches", "major_points": ["3-5 key takeaways"], "minor_points": ["0-4 smaller tips/details"]}. Each point under 18 words.',
      },
      { role: "user", content: `Lesson: ${lesson}\n\nLESSON TEXT:\n${text}` },
    ],
  });
  const parsed = parseJsonLoose<any>(content);
  const list = (v: any) => (Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean) : []);
  const major = list(parsed.major_points).slice(0, 5);
  const minor = list(parsed.minor_points).slice(0, 4);
  const summary = [
    String(parsed.summary || "").trim(),
    major.length ? "Major points:\n" + major.map((p) => `- ${p}`).join("\n") : "",
    minor.length ? "Minor points:\n" + minor.map((p) => `- ${p}`).join("\n") : "",
  ]
    .filter(Boolean)
    .join("\n");
  if (!summary) throw new Error("Empty summary");

  // Only save if the content didn't change while we were summarising.
  await db.execute({
    sql: "UPDATE documents SET summary = ? WHERE id = ? AND COALESCE(content_updated_at, '') = ?",
    args: [summary, documentId, doc.content_updated_at ? String(doc.content_updated_at) : ""],
  });
  return true;
}

const g = globalThis as unknown as { __mentorSummaries?: { running: boolean; again: boolean; failed: Set<string> } };
const state = g.__mentorSummaries || (g.__mentorSummaries = { running: false, again: false, failed: new Set<string>() });

/**
 * Summarise every ready document that has no summary yet, one at a time, in the background.
 * Safe to call often: only one worker runs; extra calls just make it look again when done.
 */
export function kickSummaries() {
  if (state.running) {
    state.again = true;
    return;
  }
  state.running = true;
  void (async () => {
    try {
      do {
        state.again = false;
        for (;;) {
          const failed = Array.from(state.failed);
          const next = await getDb().execute({
            sql: `SELECT d.id FROM documents d
                  WHERE d.status = 'ready' AND d.summary IS NULL AND COALESCE(d.file_type, '') != 'mentor_faq'
                    AND EXISTS (SELECT 1 FROM chunks c WHERE c.document_id = d.id)
                    ${failed.length ? `AND d.id NOT IN (${failed.map(() => "?").join(",")})` : ""}
                  ORDER BY d.created_at ASC LIMIT 1`,
            args: failed,
          });
          if (!next.rows.length) break;
          const id = String(next.rows[0].id);
          try {
            await summarizeDocument(id);
          } catch (err: any) {
            if (err?.status === 429 || /rate limit|429/i.test(String(err?.message))) {
              console.warn("[summaries] Groq rate limit reached; pausing summaries for 10 minutes");
              await new Promise((r) => setTimeout(r, RATE_LIMIT_PAUSE_MS));
              continue; // same document again
            }
            console.warn(`[summaries] ${id} failed (will retry after restart):`, err?.message);
            state.failed.add(id);
          }
          await new Promise((r) => setTimeout(r, DELAY_MS));
        }
      } while (state.again);
    } catch (err) {
      console.error("[summaries] worker stopped:", err);
    } finally {
      state.running = false;
    }
  })();
}
