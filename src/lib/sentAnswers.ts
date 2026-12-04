/**
 * Find and edit answers that were already sent to students in Discord: the bot's own answer, or a
 * mentor's reply posted from the review queue.
 */
import { getDb } from "./db";
import type { SentMessage } from "./discord";

export type Which = "bot" | "mentor";

function parseMessages(v: unknown): SentMessage[] {
  try {
    const a = JSON.parse(String(v ?? ""));
    return Array.isArray(a) ? a.filter((x) => x && x.c && x.m).map((x) => ({ c: String(x.c), m: String(x.m) })) : [];
  } catch {
    return [];
  }
}

async function getMessage(c: string, m: string) {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) return { status: 0, content: "" };
  const res = await fetch(`https://discord.com/api/v10/channels/${c}/messages/${m}`, { headers: { Authorization: `Bot ${token}` } });
  if (!res.ok) return { status: res.status, content: "" };
  const body = await res.json().catch(() => ({}));
  return { status: 200, content: String(body.content ?? "") };
}

export type Located =
  | { ok: true; messages: SentMessage[]; text: string }
  | { ok: false; reason: string };

/** Work out which Discord messages hold an answer, and their current text. */
export async function locateSentAnswer(questionId: string, which: Which): Promise<Located> {
  if (!process.env.DISCORD_BOT_TOKEN) return { ok: false, reason: "DISCORD_BOT_TOKEN is not set on the server." };
  const db = getDb();
  const res = await db.execute({
    sql: `SELECT q.*, r.discord_messages, r.mentor_answer, r.status AS review_status
          FROM questions q LEFT JOIN mentor_reviews r ON r.question_id = q.id WHERE q.id = ?`,
    args: [questionId],
  });
  const q: any = res.rows[0];
  if (!q) return { ok: false, reason: "Question not found." };
  if (q.source === "playground" || String(q.thread_id || "").startsWith("playground:")) {
    return { ok: false, reason: "This was asked in Test bot, so nothing was sent to Discord." };
  }

  let messages: SentMessage[] = [];
  if (which === "mentor") {
    messages = parseMessages(q.discord_messages);
    if (!messages.length) {
      return {
        ok: false,
        reason: q.mentor_answer
          ? "This reply was sent before editing was available, or wasn't posted to Discord. Post a correction in the student's thread instead."
          : "There's no mentor reply for this question.",
      };
    }
  } else {
    messages = parseMessages(q.bot_messages);
    if (!messages.length) {
      // Answers sent before all message ids were stored: only the last message id is known, which
      // is the whole answer unless it was long enough to be split.
      if (!q.bot_message_id) return { ok: false, reason: "No Discord message is linked to this answer." };
      if (String(q.answer || "").length > 1800) {
        return { ok: false, reason: "This long answer was sent in several messages before editing was available, so it can't be edited from here." };
      }
      const candidates = Array.from(new Set([q.thread_id, q.channel_id].filter(Boolean).map(String)));
      for (const c of candidates) {
        const got = await getMessage(c, String(q.bot_message_id));
        if (got.status === 200) {
          messages = [{ c, m: String(q.bot_message_id) }];
          break;
        }
      }
      if (!messages.length) return { ok: false, reason: "Couldn't find the message in Discord. It may have been deleted." };
    }
  }

  const texts: string[] = [];
  for (const { c, m } of messages) {
    const got = await getMessage(c, m);
    if (got.status === 404) return { ok: false, reason: "The message was deleted in Discord." };
    if (got.status === 403) return { ok: false, reason: "The bot no longer has access to that channel." };
    if (got.status !== 200) return { ok: false, reason: `Discord returned ${got.status || "an error"}. Try again in a moment.` };
    texts.push(got.content);
  }
  return { ok: true, messages, text: texts.join("\n") };
}

/** The answer as the bot should remember it: without the module footer or the quoted question. */
export function cleanBotText(text: string, question: string) {
  let t = text.replace(/\n*-# 📚[^\n]*\s*$/, "");
  const quote = `> ${question.slice(0, 300)}`;
  if (t.startsWith(quote)) t = t.slice(quote.length);
  return t.trim();
}

export function cleanMentorText(text: string) {
  return text.replace(/^<@!?\d+>\s*following up on your question:\s*/i, "").trim();
}
