import { NextRequest, NextResponse } from "next/server";
import { getDb, initDb, markKnowledgeRemoved } from "@/lib/db";
import { ingestText } from "@/lib/ingestion";
import { editSentMessages } from "@/lib/discord";
import { cleanBotText, cleanMentorText, locateSentAnswer, type Which } from "@/lib/sentAnswers";

export const dynamic = "force-dynamic";

const PAGE = 40;

/**
 * GET                    → answers sent to students, newest first (?q= search, ?offset= paging)
 * GET ?id=…&which=bot    → the text currently in Discord for that answer, to edit it
 */
export async function GET(req: NextRequest) {
  await initDb();
  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (id) {
    const which = (url.searchParams.get("which") === "mentor" ? "mentor" : "bot") as Which;
    return NextResponse.json(await locateSentAnswer(id, which));
  }

  const q = (url.searchParams.get("q") || "").trim();
  const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
  const like = `%${q.replace(/[%_]/g, (c) => "\\" + c)}%`;
  const rows = await getDb().execute({
    sql: `
      SELECT q.id, q.user_name, q.question, q.answer, q.created_at, q.is_flagged, q.feedback, q.source,
             q.answer_edited_at, q.topic,
             (q.bot_messages IS NOT NULL OR q.bot_message_id IS NOT NULL) AS has_bot_message,
             r.status AS review_status, r.mentor_answer, r.answer_edited_at AS mentor_edited_at,
             (r.discord_messages IS NOT NULL) AS has_mentor_message
      FROM questions q
      LEFT JOIN mentor_reviews r ON r.question_id = q.id
      WHERE COALESCE(q.source, 'message') != 'playground' AND COALESCE(q.thread_id, '') NOT LIKE 'playground:%'
        AND (? = '' OR q.question LIKE ? ESCAPE '\\' OR q.answer LIKE ? ESCAPE '\\' OR q.user_name LIKE ? ESCAPE '\\'
             OR r.mentor_answer LIKE ? ESCAPE '\\')
      ORDER BY q.created_at DESC
      LIMIT ? OFFSET ?`,
    args: [q, like, like, like, like, PAGE + 1, offset],
  });
  return NextResponse.json({ items: rows.rows.slice(0, PAGE), more: rows.rows.length > PAGE });
}

/**
 * Edit an answer that was already sent: updates the Discord message(s) in place and what the bot
 * remembers, so follow-ups in that thread use the corrected answer.
 * Body: { id, which: "bot" | "mentor", text, saveToKnowledgeBase?, moduleId? }
 */
export async function PATCH(req: NextRequest) {
  await initDb();
  const db = getDb();
  const { id, which: w, text, saveToKnowledgeBase, moduleId } = await req.json();
  const which: Which = w === "mentor" ? "mentor" : "bot";
  const newText = String(text || "").trim();
  if (!id || !newText) return NextResponse.json({ error: "id and text are required" }, { status: 400 });

  const located = await locateSentAnswer(String(id), which);
  if (located.ok === false) return NextResponse.json({ error: located.reason }, { status: 409 });

  const qRes = await db.execute({
    sql: "SELECT q.question, q.standalone_question, q.user_id, r.faq_document_id FROM questions q LEFT JOIN mentor_reviews r ON r.question_id = q.id WHERE q.id = ?",
    args: [id],
  });
  const q: any = qRes.rows[0];
  const mention = which === "mentor" && q?.user_id ? String(q.user_id) : undefined;

  const edited = await editSentMessages(located.messages, newText, mention);
  if (!edited.ok) return NextResponse.json({ error: edited.error }, { status: 502 });

  let faqDocumentId: string | null = null;
  const questionText = String(q?.standalone_question || q?.question || "");

  if (which === "bot") {
    const answer = cleanBotText(newText, String(q?.question || ""));
    await db.execute({
      sql: "UPDATE questions SET answer = ?, bot_messages = ?, answer_edited_at = CURRENT_TIMESTAMP WHERE id = ?",
      args: [answer, JSON.stringify(edited.messages), id],
    });
    if (saveToKnowledgeBase) {
      const r = await ingestText({
        moduleId: moduleId || null,
        title: `FAQ: ${questionText.slice(0, 80)}`,
        text: `Student question: ${questionText}\n\nMentor's answer: ${answer}`,
        fileType: "mentor_faq",
      });
      faqDocumentId = r.documentId;
    }
  } else {
    const answer = cleanMentorText(newText);
    await db.execute({
      sql: "UPDATE mentor_reviews SET mentor_answer = ?, discord_messages = ?, answer_edited_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE question_id = ?",
      args: [answer, JSON.stringify(edited.messages), id],
    });
    // If this reply was saved as an FAQ, replace the FAQ too so the old wording isn't reused.
    const oldFaq = q?.faq_document_id && q.faq_document_id !== "none" ? String(q.faq_document_id) : null;
    if (oldFaq) {
      const doc = await db.execute({ sql: "SELECT module_id FROM documents WHERE id = ?", args: [oldFaq] });
      const r = await ingestText({
        moduleId: doc.rows[0]?.module_id ? String(doc.rows[0].module_id) : null,
        title: `FAQ: ${questionText.slice(0, 80)}`,
        text: `Student question: ${questionText}\n\nMentor's answer: ${answer}`,
        fileType: "mentor_faq",
      });
      faqDocumentId = r.documentId;
      await db.batch(
        [
          { sql: "DELETE FROM chunks WHERE document_id = ?", args: [oldFaq] },
          { sql: "DELETE FROM documents WHERE id = ?", args: [oldFaq] },
          { sql: "UPDATE mentor_reviews SET faq_document_id = ? WHERE question_id = ?", args: [faqDocumentId, id] },
        ],
        "write"
      );
      await markKnowledgeRemoved();
    }
  }

  return NextResponse.json({ success: true, faqDocumentId });
}
