import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, initDb } from "@/lib/db";
import { ingestText } from "@/lib/ingestion";
import { postChannelMessages } from "@/lib/discord";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  await initDb();
  const status = new URL(req.url).searchParams.get("status") || "all";
  const rows = await getDb().execute({
    sql: `
      SELECT q.id AS question_id, q.user_id, q.user_name, q.question, q.standalone_question, q.topic,
             q.answer AS bot_draft_answer, q.confidence_score, q.flag_reason, q.created_at, q.thread_id,
             q.channel_id, q.source, r.id AS review_id, r.mentor_notes, r.mentor_answer,
             COALESCE(r.status, 'pending') AS status
      FROM questions q
      LEFT JOIN mentor_reviews r ON r.question_id = q.id
      WHERE q.is_flagged = 1 AND (? = 'all' OR COALESCE(r.status, 'pending') = ?)
      ORDER BY CASE WHEN COALESCE(r.status, 'pending') = 'pending' THEN 0 ELSE 1 END, q.created_at DESC
      LIMIT 200`,
    args: [status, status],
  });
  return NextResponse.json(rows.rows);
}

/**
 * Resolve a flagged question.
 * action "answer" (default): save the mentor's answer, post it to the student's Discord thread,
 *                            and optionally save it to the knowledge base as an FAQ.
 * action "dismiss": the bot's answer was fine, just close it.
 */
export async function POST(req: NextRequest) {
  await initDb();
  const db = getDb();
  const { questionId, mentorAnswer, addToKnowledgeBase, moduleId, postToDiscord, action } = await req.json();
  if (!questionId) return NextResponse.json({ error: "questionId is required" }, { status: 400 });

  const qRes = await db.execute({ sql: "SELECT * FROM questions WHERE id = ?", args: [questionId] });
  const q = qRes.rows[0];
  if (!q) return NextResponse.json({ error: "Question not found" }, { status: 404 });

  const newStatus = action === "dismiss" ? "dismissed" : "resolved";
  const answer = String(mentorAnswer || "").trim();
  if (newStatus === "resolved" && !answer) return NextResponse.json({ error: "mentorAnswer is required" }, { status: 400 });

  const existing = await db.execute({ sql: "SELECT id FROM mentor_reviews WHERE question_id = ?", args: [questionId] });
  if (existing.rows.length) {
    await db.execute({
      sql: "UPDATE mentor_reviews SET mentor_answer = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE question_id = ?",
      args: [answer || null, newStatus, questionId],
    });
  } else {
    await db.execute({
      sql: "INSERT INTO mentor_reviews (id, question_id, mentor_answer, status) VALUES (?, ?, ?, ?)",
      args: ["rev_" + crypto.randomUUID(), questionId, answer || null, newStatus],
    });
  }

  let posted = false;
  const isPlayground = q.source === "playground" || String(q.thread_id || "").startsWith("playground:");
  const target = q.thread_id ? String(q.thread_id) : q.channel_id ? String(q.channel_id) : null;
  if (newStatus === "resolved" && postToDiscord !== false && target && !isPlayground) {
    const r = await postChannelMessages(target, `<@${q.user_id}> following up on your question:\n\n${answer}`, String(q.user_id));
    posted = r.ok;
    // Remember the messages so this reply can be edited later from "Sent answers".
    if (r.messages.length) {
      await db.execute({ sql: "UPDATE mentor_reviews SET discord_messages = ? WHERE question_id = ?", args: [JSON.stringify(r.messages), questionId] });
    }
  }

  let faqDocumentId: string | null = null;
  if (newStatus === "resolved" && addToKnowledgeBase) {
    const questionText = String(q.standalone_question || q.question);
    const r = await ingestText({
      moduleId: moduleId || null,
      title: `FAQ: ${questionText.slice(0, 80)}`,
      text: `Student question: ${questionText}\n\nMentor's answer: ${answer}`,
      fileType: "mentor_faq",
    });
    faqDocumentId = r.documentId;
  }
  if (newStatus === "resolved") {
    // Link the answer to its FAQ document: if that FAQ is deleted later, the answer stops being reused.
    await db.execute({
      sql: "UPDATE mentor_reviews SET faq_document_id = ? WHERE question_id = ? AND status = 'resolved'",
      args: [faqDocumentId || "none", questionId],
    });
  }

  return NextResponse.json({ success: true, posted, faqDocumentId });
}
