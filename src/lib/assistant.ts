import crypto from "crypto";
import { getDb, initDb, getSetting, DEFAULT_MENTOR_PROMPT } from "./db";
import { searchKnowledgeBase, moduleLabel } from "./search";
import { analyzeQuestion, generateMentorshipAnswer, ConversationTurn } from "./groq";
import { sendMentorReviewAlert, hasAllowedRole } from "./discord";
import { buildOverviewSources } from "./overview";
import { sortModules } from "./moduleOrder";

const WHOLE_COURSE_RE = /\b(others?|the rest|remaining|all (?:the )?modules|every module|each module|whole course|entire course|full course)\b/i;

/** Characters of lesson summaries sent for an overview answer (~4k tokens; fits Groq free-tier limits). */
const OVERVIEW_BUDGET_CHARS = 16000;

export interface ProcessQuestionInput {
  userId: string;
  userName: string;
  guildId?: string;
  channelId: string; // the Q&A channel (parent channel when inside a thread)
  threadId?: string; // conversation thread, if any
  memberRoles?: string[]; // undefined = bypass role check (admins / owner)
  question: string;
  source?: "message" | "slash" | "playground";
}

export interface ProcessQuestionOutput {
  status: "success" | "denied_role" | "denied_channel";
  message: string;
  questionId?: string;
  isFlagged?: boolean;
  confidenceScore?: number;
  referencedModules?: string[];
}

// Capitalised words that are NOT case-specific (product names, question words, etc.).
const GENERIC_CAPS = new Set(
  (
    "FAQ I Im Do Does Did Can Could Should Would Will Is Are Am What When Where Why How Which Who My Our The A An If " +
    "Airbnb VRBO Booking STR STRs Superhost PriceLabs Wheelhouse Beyond AirDNA Module Guest Guests Host Hosts US USA " +
    "Student Mentor Yes No Ok Okay Hi Hey Thanks Please Also And Or But"
  ).split(" ").map((w) => w.toLowerCase())
);

/** Proper nouns (cities, states, names) that make a saved FAQ specific to one case. */
function faqSpecificTerms(text: string): string[] {
  const words: string[] = text.replace(/^FAQ:\s*/, "").match(/\b[A-Z][a-zA-Z]{2,}\b/g) || [];
  return Array.from(new Set(words.filter((w) => !GENERIC_CAPS.has(w.toLowerCase()))));
}

function parseIds(v: unknown): string[] | null {
  if (v === null || v === undefined || v === "") return null;
  try {
    const a = JSON.parse(String(v));
    return Array.isArray(a) ? a.map(String) : null;
  } catch {
    return null;
  }
}

/**
 * Is an earlier answer still safe to reuse? It must not rest on knowledge that has since been
 * deleted or replaced — otherwise the bot would keep repeating removed content in follow-ups.
 * - Bot answers: every source document must still exist with unchanged content.
 * - Mentor answers saved as an FAQ: that FAQ document must still exist.
 * - Older rows without source tracking: only if nothing was removed after them.
 */
async function filterStillValid<T extends { created_at: string; source_ids: string[] | null; faq_document_id: string | null }>(
  rows: T[]
): Promise<T[]> {
  if (!rows.length) return rows;
  const lastRemoval = await getSetting("kb_last_removal_at", "");
  const ids = Array.from(
    new Set(rows.flatMap((r) => [...(r.source_ids || []), ...(r.faq_document_id && r.faq_document_id !== "none" ? [r.faq_document_id] : [])]))
  );
  const docs = new Map<string, string | null>(); // id -> content_updated_at
  if (ids.length) {
    const res = await getDb().execute({
      sql: `SELECT id, content_updated_at FROM documents WHERE id IN (${ids.map(() => "?").join(",")})`,
      args: ids,
    });
    for (const d of res.rows) docs.set(String(d.id), d.content_updated_at ? String(d.content_updated_at) : null);
  }
  const current = (id: string, since: string) => docs.has(id) && !(docs.get(id) && docs.get(id)! > since);

  return rows.filter((r) => {
    if (r.faq_document_id && r.faq_document_id !== "none" && !docs.has(r.faq_document_id)) return false;
    if (r.source_ids) return r.source_ids.every((id) => current(id, r.created_at));
    if (r.faq_document_id) return true; // mentor answer not saved to the knowledge base, or FAQ still present
    return !lastRemoval || r.created_at >= lastRemoval;
  });
}

/** Previous turns of this conversation, from our own DB (works for threads AND /ask). */
export async function loadHistory(input: ProcessQuestionInput): Promise<ConversationTurn[]> {
  const db = getDb();
  const cols = `q.question, q.answer, q.created_at, q.source_document_ids, r.mentor_answer, r.faq_document_id`;
  const res = input.threadId
    ? await db.execute({
        sql: `SELECT ${cols} FROM questions q
              LEFT JOIN mentor_reviews r ON r.question_id = q.id AND r.status = 'resolved'
              WHERE q.thread_id = ? ORDER BY q.created_at DESC LIMIT 6`,
        args: [input.threadId],
      })
    : await db.execute({
        // No thread (e.g. /ask in the channel): treat the same user's last 30 minutes as one conversation.
        sql: `SELECT ${cols} FROM questions q
              LEFT JOIN mentor_reviews r ON r.question_id = q.id AND r.status = 'resolved'
              WHERE q.user_id = ? AND q.channel_id = ? AND q.thread_id IS NULL
                AND q.created_at >= datetime('now', '-30 minutes')
              ORDER BY q.created_at DESC LIMIT 4`,
        args: [input.userId, input.channelId],
      });

  const rows = res.rows.map((row) => {
    const mentor = row.mentor_answer ? String(row.mentor_answer) : null;
    return {
      question: String(row.question),
      answer: mentor || String(row.answer),
      created_at: String(row.created_at),
      // A mentor's reply replaces the bot's answer, so only the mentor's FAQ link matters then.
      source_ids: mentor ? null : parseIds(row.source_document_ids),
      faq_document_id: mentor ? (row.faq_document_id ? String(row.faq_document_id) : null) : null,
    };
  });
  const valid = await filterStillValid(rows);

  const turns: ConversationTurn[] = [];
  for (const row of valid.slice().reverse()) {
    turns.push({ role: "user", content: row.question });
    turns.push({ role: "assistant", content: row.answer });
  }
  return turns;
}

export async function processMentorshipQuestion(input: ProcessQuestionInput): Promise<ProcessQuestionOutput> {
  await initDb();
  const db = getDb();

  const allowedChannelId = process.env.DISCORD_QA_CHANNEL_ID;
  if (allowedChannelId && input.channelId !== allowedChannelId) {
    return { status: "denied_channel", message: `Questions are answered in <#${allowedChannelId}> — ask there and I'll jump in!` };
  }
  if (input.memberRoles && !hasAllowedRole(input.memberRoles, process.env.DISCORD_MENTEE_ROLE_ID)) {
    return {
      status: "denied_role",
      message: "🔒 This channel is for active mentorship members. If you've just joined, ask the team to activate your member role.",
    };
  }

  const [history, modulesRes, mentorPrompt, writingSamples, thresholdStr, pastAnswersRes] = await Promise.all([
    loadHistory(input),
    db.execute("SELECT module_number, title FROM modules"),
    getSetting("mentor_prompt", DEFAULT_MENTOR_PROMPT),
    getSetting("writing_samples", ""),
    getSetting("confidence_threshold", "0.70"),
    db.execute(
      `SELECT mentor_answer, faq_document_id, updated_at FROM mentor_reviews
       WHERE status = 'resolved' AND length(mentor_answer) > 40
       ORDER BY updated_at DESC LIMIT 10`
    ),
  ]);

  const moduleTitles = sortModules(modulesRes.rows as any[]).map((r) =>
    moduleLabel({ module_number: r.module_number === null ? null : Number(r.module_number), module_title: String(r.title) })!
  );

  // 1. Understand the question (resolve follow-ups, intent, semantic search queries)
  const analysis = await analyzeQuestion({ question: input.question, history, moduleTitles });

  // 2. Retrieve course material.
  // "Overview of the course / of Module 3" can't be answered from a few search hits, so those
  // questions get every requested module's lesson summaries instead.
  // "…and the others / the rest / all modules / whole course" always means the whole course,
  // whatever the analysis model decided (it sometimes narrows it to the one module named).
  if (analysis.scope === "module_overview" && WHOLE_COURSE_RE.test(`${input.question} ${analysis.standalone_question}`)) {
    analysis.scope = "course_overview";
  }
  const overview = analysis.intent === "course_question" && analysis.scope !== "specific";
  const overviewData = overview
    ? await buildOverviewSources(analysis.scope === "module_overview" ? analysis.module_numbers : null, OVERVIEW_BUDGET_CHARS)
    : null;
  const retrieved =
    analysis.intent === "small_talk"
      ? []
      : await searchKnowledgeBase([input.question, analysis.standalone_question, ...analysis.search_queries], overview ? 3 : 6);

  // Saved FAQ answers are tied to one student's case. Drop any FAQ about a specific
  // place/name the student never mentioned, so e.g. a Miami licensing answer is never
  // shown to the model (or compared against) when someone asks about Austin.
  const conversationText = [input.question, analysis.standalone_question, ...history.map((h) => h.content)].join(" ").toLowerCase();
  const results = retrieved.filter((r) => {
    if (!r.document_title.startsWith("FAQ:")) return true;
    const specifics = faqSpecificTerms(r.document_title + " " + (r.content.match(/^Student question:(.*)$/m)?.[1] || ""));
    return specifics.every((t) => conversationText.includes(t.toLowerCase()));
  });

  const searchSources = results.map((r) => {
    const mod = moduleLabel(r);
    const isFaq = r.document_title.startsWith("FAQ:");
    const where = isFaq
      ? `Mentor's verified FAQ answer${mod ? ` (${mod})` : ""} — authoritative ONLY for the exact situation it describes (same city/case). Never mention it, its city or that another student asked; don't call it a course section`
      : [mod, r.document_title].filter(Boolean).join(" — ");
    return {
      label: `${where || "General material"}${r.timestamp_info ? ` (timestamp ${r.timestamp_info})` : ""}`,
      module_label: mod,
      content: r.content,
    };
  });
  const sources = overviewData ? [...overviewData.sources, ...searchSources] : searchSources;

  // 3. Answer in the mentor's voice
  const answerParams = {
    question: input.question,
    standaloneQuestion: analysis.standalone_question,
    intent: analysis.intent,
    sources,
    conversationHistory: history,
    mentorPrompt,
    writingSamples,
    pastMentorAnswers: (
      await filterStillValid(
        pastAnswersRes.rows.map((r) => ({
          answer: String(r.mentor_answer),
          created_at: String(r.updated_at),
          source_ids: null,
          faq_document_id: r.faq_document_id ? String(r.faq_document_id) : null,
        }))
      )
    )
      .slice(0, 3)
      .map((r) => r.answer),
    confidenceThreshold: parseFloat(thresholdStr) || 0.7,
    studentName: input.userName,
    overview,
  };
  let result = await generateMentorshipAnswer(answerParams);
  // A whole-course overview can exceed Groq's per-request size limit on the free tier: retry smaller.
  if (overview && /answer generation error/i.test(result.flag_reason || "") && /413|too large|tokens per minute|context/i.test(result.flag_reason || "")) {
    const smaller = await buildOverviewSources(analysis.scope === "module_overview" ? analysis.module_numbers : null, OVERVIEW_BUDGET_CHARS / 2);
    result = await generateMentorshipAnswer({ ...answerParams, sources: [...smaller.sources, ...searchSources] });
  }

  // 4. Record
  const questionId = "q_" + crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO questions (id, user_id, user_name, channel_id, thread_id, question, answer, confidence_score,
            is_flagged, flag_reason, referenced_modules, standalone_question, topic, intent, source, source_document_ids)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      questionId,
      input.userId,
      input.userName,
      input.channelId,
      input.threadId || null,
      input.question,
      result.answer,
      result.confidence_score,
      result.is_flagged ? 1 : 0,
      result.flag_reason || null,
      JSON.stringify(result.referenced_modules),
      analysis.standalone_question,
      analysis.topic,
      analysis.intent,
      input.source || "message",
      // Every document the model saw for this answer, so it can be forgotten if one is removed.
      JSON.stringify(Array.from(new Set([...results.map((r) => r.document_id), ...(overviewData?.documentIds || [])]))),
    ],
  });

  // 5. Flag for mentor review
  if (result.is_flagged) {
    await db.execute({
      sql: `INSERT INTO mentor_reviews (id, question_id, mentor_notes, status) VALUES (?, ?, ?, 'pending')`,
      args: ["rev_" + crypto.randomUUID(), questionId, result.flag_reason || "Low confidence"],
    });
    const reviewChannelId = process.env.DISCORD_REVIEW_CHANNEL_ID;
    const botToken = process.env.DISCORD_BOT_TOKEN;
    if (reviewChannelId && botToken && input.source !== "playground") {
      const guildId = input.guildId || process.env.DISCORD_GUILD_ID;
      await sendMentorReviewAlert({
        botToken,
        reviewChannelId,
        question:
          analysis.standalone_question !== input.question
            ? `${input.question}\n*(interpreted as: ${analysis.standalone_question})*`
            : input.question,
        menteeName: input.userName,
        reason: result.flag_reason,
        confidenceScore: result.confidence_score,
        answerSummary: result.answer,
        jumpUrl: guildId ? `https://discord.com/channels/${guildId}/${input.threadId || input.channelId}` : undefined,
        dashboardUrl: process.env.DASHBOARD_URL ? `${process.env.DASHBOARD_URL.replace(/\/$/, "")}/?tab=flagged` : undefined,
      }).catch((e) => console.error("Review alert failed:", e));
    }
  }

  let message = result.answer;
  // An overview already names every module; a footer listing them all again is just noise.
  if (result.referenced_modules.length && !overview) {
    message += `\n\n-# 📚 ${result.referenced_modules.join(" • ")}`;
  }

  return {
    status: "success",
    message,
    questionId,
    isFlagged: result.is_flagged,
    confidenceScore: result.confidence_score,
    referencedModules: result.referenced_modules,
  };
}

/**
 * Link the Discord messages the bot sent to the question: the last one for older reaction-based
 * ratings, and all of them (with their channel) so an admin can edit the answer later.
 */
export async function attachBotMessage(questionId: string, messageId: string, all?: Array<{ c: string; m: string }>) {
  await getDb().execute({
    sql: "UPDATE questions SET bot_message_id = ?, bot_messages = COALESCE(?, bot_messages) WHERE id = ?",
    args: [messageId, all?.length ? JSON.stringify(all) : null, questionId],
  });
}

export type FeedbackResult =
  | { status: "not_found" }
  | { status: "not_asker" }
  | { status: "recorded"; flaggedNow: boolean; previous: number | null };

/**
 * Record a Helpful / Not helpful rating. Only the student who asked can rate.
 * Looked up by question id (buttons) or by the bot's message id (legacy reactions).
 */
export async function recordFeedback(
  ref: { questionId?: string; botMessageId?: string },
  userId: string,
  value: 1 | -1
): Promise<FeedbackResult> {
  await initDb();
  const db = getDb();
  const q = ref.questionId
    ? await db.execute({ sql: "SELECT id, user_id, is_flagged, feedback FROM questions WHERE id = ?", args: [ref.questionId] })
    : await db.execute({ sql: "SELECT id, user_id, is_flagged, feedback FROM questions WHERE bot_message_id = ?", args: [ref.botMessageId || ""] });
  if (!q.rows.length) return { status: "not_found" };
  if (String(q.rows[0].user_id) !== userId) return { status: "not_asker" };
  const id = String(q.rows[0].id);
  const previous = q.rows[0].feedback === null ? null : Number(q.rows[0].feedback);
  await db.execute({ sql: "UPDATE questions SET feedback = ? WHERE id = ?", args: [value, id] });
  // A 👎 on an un-flagged answer sends it to the review queue.
  if (value === -1 && Number(q.rows[0].is_flagged) !== 1) {
    await db.batch(
      [
        { sql: "UPDATE questions SET is_flagged = 1, flag_reason = 'Student marked answer as not helpful' WHERE id = ?", args: [id] },
        {
          sql: "INSERT INTO mentor_reviews (id, question_id, mentor_notes, status) VALUES (?, ?, 'Student marked answer as not helpful', 'pending')",
          args: ["rev_" + crypto.randomUUID(), id],
        },
      ],
      "write"
    );
    return { status: "recorded", flaggedNow: true, previous };
  }
  return { status: "recorded", flaggedNow: false, previous };
}
