import Groq from "groq-sdk";

let groqInstance: Groq | null = null;

export function getGroqClient(): Groq {
  if (!groqInstance) {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) throw new Error("GROQ_API_KEY environment variable is missing.");
    groqInstance = new Groq({ apiKey, maxRetries: 1, timeout: 60_000 });
  }
  return groqInstance;
}

/** Big model for answers, small/fast model for query understanding & indexing, vision model for images. */
export const MODELS = {
  answer: () => uniq([process.env.GROQ_MODEL, "openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"]),
  fast: () => uniq([process.env.GROQ_FAST_MODEL, "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "openai/gpt-oss-120b"]),
  vision: () => uniq([process.env.GROQ_VISION_MODEL, "qwen/qwen3.8-27b", "meta-llama/llama-4-scout-17b-16e-instruct"]),
};

function uniq(list: Array<string | undefined>): string[] {
  return Array.from(new Set(list.filter((m): m is string => !!m && m.trim().length > 0)));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ChatOptions {
  messages: any[];
  models: string[];
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
}

/** Calls Groq with model fallback. Waits briefly and retries on rate limits (free tier). */
export async function chatCompletion(opts: ChatOptions): Promise<{ content: string; model: string }> {
  const groq = getGroqClient();
  let lastError: any = null;

  for (const model of opts.models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const body: any = {
          model,
          messages: opts.messages,
          temperature: opts.temperature ?? 0.4,
          max_completion_tokens: opts.maxTokens ?? 2048,
        };
        if (opts.json) body.response_format = { type: "json_object" };
        if (model.startsWith("openai/gpt-oss")) body.reasoning_effort = "medium";
        if (model.startsWith("qwen/")) body.reasoning_format = "hidden";

        const completion: any = await groq.chat.completions.create(body);
        const content = stripThinking(completion.choices?.[0]?.message?.content || "");
        if (!content.trim()) throw new Error("Empty completion");
        return { content, model };
      } catch (err: any) {
        lastError = err;
        const status = err?.status;
        if (status === 429 && attempt === 0) {
          const retryAfter = Number(err?.headers?.["retry-after"]) || 3;
          if (retryAfter <= 12) {
            await sleep(retryAfter * 1000);
            continue;
          }
        }
        console.warn(`[llm] ${model} failed (${status || ""} ${String(err?.message || err).slice(0, 160)})`);
        break; // move on to next model
      }
    }
  }
  throw lastError || new Error("All models failed");
}

function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

export function parseJsonLoose<T = any>(raw: string): T {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new Error("Model did not return valid JSON");
  }
}

export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
}

// ---------------------------------------------------------------------------
// 1. Query understanding: resolve follow-ups, classify intent, expand search
// ---------------------------------------------------------------------------

export type QuestionIntent = "course_question" | "small_talk" | "off_topic" | "account_or_admin";

/** specific = a normal question; course_overview / module_overview = "what does the course / Module 3 cover". */
export type QuestionScope = "specific" | "course_overview" | "module_overview";

export interface QueryAnalysis {
  standalone_question: string;
  intent: QuestionIntent;
  search_queries: string[];
  topic: string;
  scope: QuestionScope;
  module_numbers: number[];
}

export async function analyzeQuestion(params: {
  question: string;
  history: ConversationTurn[];
  moduleTitles: string[];
}): Promise<QueryAnalysis> {
  const historyText = params.history.length
    ? params.history
        .slice(-6)
        .map((t) => `${t.role === "user" ? "Student" : "Mentor"}: ${t.content.slice(0, 600)}`)
        .join("\n")
    : "(no previous messages)";

  const system = `You help a mentor's Q&A bot for an Airbnb / short-term-rental hosting coaching program understand student messages.
Return ONLY JSON:
{
  "standalone_question": "the student's latest message rewritten as a complete, self-contained question, resolving words like 'it', 'that', 'the second one' from the conversation. Keep their meaning; fix typos.",
  "intent": "course_question | small_talk | off_topic | account_or_admin",
  "search_queries": ["3-5 short search queries that would find the answer in course material. Use different wordings, synonyms and the terms a course would use (e.g. 'occupancy' for 'how often booked', 'dynamic pricing' for 'changing my price', 'cleaning fee', 'house rules', 'superhost', 'listing photos')."],
  "topic": "2-4 word topic label in Title Case, e.g. 'Pricing Strategy', 'Guest Communication', 'Listing Photos', 'Cleaning & Turnovers', 'Regulations & Permits'",
  "scope": "specific | course_overview | module_overview",
  "module_numbers": [3]
}
Scope guide: course_overview = asks about the whole course or all modules (overview, outline, syllabus, "what will I learn", "list every module", "brief of each module", "what about the other modules"); module_overview = asks what one or more particular modules cover or for their summary/key points ("what's in Module 3", "summarise modules 4-6"); otherwise specific. module_numbers = the module numbers asked about (expand ranges, e.g. 4-6 → [4,5,6]; a follow-up naming a module "and the others/the rest" → course_overview); [] if none.
Intent guide: small_talk = greetings/thanks/"who are you"; account_or_admin = billing, access, refunds, call scheduling, anything only the mentor's team can handle; off_topic = unrelated to hosting/real estate/business; otherwise course_question.
Course modules: ${params.moduleTitles.length ? params.moduleTitles.join(" | ") : "(none yet)"}`;

  try {
    const { content } = await chatCompletion({
      models: MODELS.fast(),
      json: true,
      temperature: 0.1,
      maxTokens: 700,
      messages: [
        { role: "system", content: system },
        { role: "user", content: `Conversation so far:\n${historyText}\n\nLatest student message:\n${params.question}` },
      ],
    });
    const parsed = parseJsonLoose<any>(content);
    const intents: QuestionIntent[] = ["course_question", "small_talk", "off_topic", "account_or_admin"];
    const scopes: QuestionScope[] = ["specific", "course_overview", "module_overview"];
    const moduleNumbers: number[] = Array.isArray(parsed.module_numbers)
      ? parsed.module_numbers.map((n: any) => parseInt(String(n), 10)).filter((n: number) => Number.isFinite(n) && n >= 0 && n < 1000)
      : [];
    let scope: QuestionScope = scopes.includes(parsed.scope) ? parsed.scope : "specific";
    if (scope === "module_overview" && !moduleNumbers.length) scope = "course_overview";
    return {
      scope,
      module_numbers: Array.from(new Set(moduleNumbers)).slice(0, 30),
      standalone_question: String(parsed.standalone_question || params.question).trim(),
      intent: intents.includes(parsed.intent) ? parsed.intent : "course_question",
      search_queries: Array.isArray(parsed.search_queries)
        ? parsed.search_queries.map(String).filter(Boolean).slice(0, 5)
        : [],
      topic: String(parsed.topic || "General").slice(0, 40),
    };
  } catch (err) {
    console.warn("[llm] analyzeQuestion failed, using raw question:", (err as Error).message);
    return { standalone_question: params.question, intent: "course_question", search_queries: [], topic: "General", scope: "specific", module_numbers: [] };
  }
}

// ---------------------------------------------------------------------------
// 2. Answer generation
// ---------------------------------------------------------------------------

export interface ContextSource {
  label: string; // e.g. "Module 3: Pricing — Lesson video (04:10 - 05:02)"
  module_label: string | null; // e.g. "Module 3: Pricing"
  content: string;
}

export interface AnswerResult {
  answer: string;
  confidence_score: number;
  is_flagged: boolean;
  flag_reason?: string;
  referenced_modules: string[];
}

export async function generateMentorshipAnswer(params: {
  question: string;
  standaloneQuestion: string;
  intent: QuestionIntent;
  sources: ContextSource[];
  conversationHistory: ConversationTurn[];
  mentorPrompt: string;
  writingSamples: string;
  pastMentorAnswers: string[];
  confidenceThreshold: number;
  studentName: string;
  /** Answering "what does the course / this module cover" from lesson summaries. */
  overview?: boolean;
}): Promise<AnswerResult> {
  const threshold = params.confidenceThreshold;

  const sourcesText = params.sources.length
    ? params.sources.map((s, i) => `[S${i + 1}] ${s.label}\n${s.content}`).join("\n\n")
    : "(No matching course material was found.)";

  const voiceExamples = [params.writingSamples.trim(), ...params.pastMentorAnswers.map((a) => a.trim())]
    .filter(Boolean)
    .join("\n---\n")
    .slice(0, 4000);

  const system = `${params.mentorPrompt.trim()}

${voiceExamples ? `HOW THE MENTOR ACTUALLY WRITES (match this voice, rhythm, vocabulary and level of detail; never copy these word-for-word unless they answer the question):\n"""\n${voiceExamples}\n"""\n` : ""}
HOW TO ANSWER
- You ARE the mentor replying in Discord. Never say you are an AI, a bot, or "based on the provided context/sources". Never mention "S1", "sources", "excerpts", "snippets", "the material (provided)", "what we have here" or "knowledge base" to the student — it's your own course, talk about it like you made it.
- Don't frame answers as "based on what we have / the material so far / what's uploaded". Just answer.
- Never describe what a module or lesson covers unless the course material below shows it. No "it naturally follows", no guessed module titles or topics. Never send students to a portal, dashboard, syllabus or course page unless the material mentions one.
- Think about what the student is really trying to achieve, not just their exact words. If the question is vague, answer the most likely meaning and ask one short clarifying question at the end.
- Ground facts, numbers, steps and frameworks in the course material below. You may add general, widely-accepted short-term-rental best practice to connect ideas, but never invent course-specific claims, prices, module names or promises.
- Laws, permits, licenses, taxes, insurance, HOA rules and anything city-specific: if the course material doesn't state it, do NOT give specific rules, rates, fees or deadlines (they change and vary by city). Explain the general things to check and where (city/county STR office, Airbnb's local laws page, an accountant) instead.
- Each student's question is private. Never refer to other students, other conversations, or other cities/cases found in the material (no "just like Miami", "another student asked"). If the material is about a different city or situation than the student's, don't apply its specifics to them.
- Don't open with filler like "Great question!" or "Absolutely!". Get to the point the way a busy mentor would.
- When the material covers it, naturally point to where it's taught (e.g. "we go deep on this in Module 3 — Pricing"). Use only module names that appear in the material.
- Discord formatting: short paragraphs, bullets for steps, **bold** sparingly, no tables, no headings bigger than ###. ${
    params.overview
      ? "This is a course/module overview: go through EVERY module in the material, in module order, each with a one-line brief plus its major points (and minor points if asked). Keep each point short. Up to 3500 characters."
      : "Aim for 80-250 words unless the question needs more. Hard limit 1700 characters."
  }
- Address the student naturally (their name is ${params.studentName}); don't use it in every message.

CONFIDENCE (be honest, it decides if the mentor personally reviews this)
- 0.85-1.0: course material directly answers it.
- 0.6-0.84: material partly covers it; you filled gaps with general best practice.
- below 0.6: material doesn't cover it, or it needs the mentor's personal judgement (their specific property/legal/financial situation, refunds, access, opinions on a specific deal).
If confidence < ${threshold}, still give the most helpful answer you safely can, then add one natural sentence telling them you'll double-check this personally / get back to them (in the mentor's voice, e.g. "Let me double-check this one and get back to you here.").

Return ONLY JSON:
{"answer": "message to send in Discord", "confidence_score": 0.0-1.0, "used_sources": [1, 3], "flag_reason": "REQUIRED whenever confidence < ${threshold}: one specific sentence for the mentor saying what is missing or uncertain, e.g. 'Austin-specific STR licensing isn't covered in the course material' or 'Course covers cleaning fees but not how to handle a guest refund dispute'. Never just 'Low confidence'. null otherwise."}`;

  const messages: any[] = [{ role: "system", content: system }];
  for (const turn of params.conversationHistory.slice(-8)) {
    messages.push({ role: turn.role, content: turn.content.slice(0, 1500) });
  }

  const intentNote =
    params.intent === "small_talk"
      ? "This is small talk — reply briefly and warmly in the mentor's voice, and invite them to ask anything about their hosting business. Confidence 1.0."
      : params.intent === "account_or_admin"
        ? "This is an account/admin request only the mentor's team can handle — acknowledge it, tell them you'll get the team to look at it, confidence 0.3."
        : params.intent === "off_topic"
          ? "This seems unrelated to the program — gently steer back to their hosting business. Confidence 0.9 unless it's actually relevant."
          : params.overview
            ? "The course material below is a lesson-by-lesson summary of the modules asked about. Build the overview only from it, in module order. Modules marked as having no breakdown yet: never guess their content — group them all into ONE short line at the end (e.g. \"Modules 9–17 and 19–24: I'll share their breakdowns with you soon.\"). Don't use the words uploaded, placeholder, material or content library."
            : "";

  messages.push({
    role: "user",
    content: `COURSE MATERIAL:\n${sourcesText}\n\nSTUDENT'S MESSAGE:\n${params.question}\n\n(Interpreted as: ${params.standaloneQuestion})${intentNote ? `\n\nNOTE: ${intentNote}` : ""}`,
  });

  try {
    const { content } = await chatCompletion({
      models: MODELS.answer(),
      messages,
      json: true,
      temperature: params.overview ? 0.3 : 0.5,
      maxTokens: params.overview ? 5000 : 3000,
    });
    const parsed = parseJsonLoose<any>(content);

    let confidence = clamp01(typeof parsed.confidence_score === "number" ? parsed.confidence_score : parseFloat(parsed.confidence_score) || 0.5);

    // Retrieval sanity check: a course question with zero material can't be high-confidence.
    if (params.intent === "course_question" && params.sources.length === 0) confidence = Math.min(confidence, 0.5);
    if (params.intent === "small_talk" || params.intent === "off_topic") confidence = Math.max(confidence, 0.9);
    if (params.intent === "account_or_admin") confidence = Math.min(confidence, 0.4);

    const used: number[] = Array.isArray(parsed.used_sources)
      ? parsed.used_sources.map((n: any) => parseInt(String(n).replace(/\D/g, ""), 10)).filter((n: number) => n >= 1 && n <= params.sources.length)
      : [];
    const referenced = Array.from(
      new Set(used.map((n) => params.sources[n - 1].module_label).filter((m): m is string => !!m))
    );

    const isFlagged = confidence < threshold;
    let flagReason = String(parsed.flag_reason || "").trim();
    if (isFlagged && (!flagReason || /^low confidence\.?$/i.test(flagReason) || flagReason === "null")) {
      flagReason =
        params.intent === "account_or_admin"
          ? "Account/admin request that only you or your team can handle"
          : params.sources.length === 0
            ? `No course material matches this question (topic: "${params.standaloneQuestion.slice(0, 120)}")`
            : used.length === 0
              ? `Found related material (${Array.from(new Set(params.sources.map((s) => s.module_label || "General"))).join(", ")}) but none of it directly answers this`
              : `Course material only partly covers this; the reply mixes in general advice (${referenced.join(", ") || "General"})`;
    }
    let answer = String(parsed.answer || "").trim();
    if (!answer) throw new Error("Empty answer");
    answer = stripSourceTags(answer);

    return {
      answer,
      confidence_score: confidence,
      is_flagged: isFlagged,
      flag_reason: isFlagged ? flagReason : undefined,
      referenced_modules: referenced,
    };
  } catch (err: any) {
    console.error("[llm] answer generation failed:", err?.message || err);
    return {
      answer: "Give me a moment on this one — I want to make sure I give you the right answer. I'll get back to you here shortly.",
      confidence_score: 0,
      is_flagged: true,
      flag_reason: `Answer generation error: ${String(err?.message || "unknown").slice(0, 200)}`,
      referenced_modules: [],
    };
  }
}

/**
 * Remove leaked internal source tags: "[S1]", "(S2, S3)", "See: … S1, S3, S4", "Covered in S5."
 * Lines that only pointed at sources are dropped entirely.
 */
export function stripSourceTags(text: string): string {
  const tag = String.raw`\bS\d{1,2}(?:\s*(?:,|&|and)\s*S?\d{1,2})*\b`;
  // A whole line that only points at sources, e.g. "- See: the repeated emphasis in S1, S3, S4."
  const sourceOnlyLine = new RegExp(String.raw`^\s*[-*•]?\s*(?:\*\*)?(?:see|source|sources|covered in|ref)\b.*${tag}[^a-z]*$`, "i");
  return text
    // Asides about the bot's inputs, e.g. "(the topics aren't listed in the material we have)".
    .replace(/\s*\((?=[^()]*\b(?:material|excerpts?|snippets?|sources?|knowledge base|uploaded)\b)[^()]*\)/gi, "")
    .split("\n")
    .filter((line) => !sourceOnlyLine.test(line))
    .join("\n")
    .replace(new RegExp(String.raw`\s*[\[(]\s*(?:see\s+|in\s+)?${tag}\s*[\])]`, "gi"), "") // [S1], (S2, S3)
    .replace(new RegExp(String.raw`\s*,?\s*(?:—|–|-)?\s*\b(?:see:?|covered in|as (?:shown|covered) in|in|from)\s+${tag}`, "gi"), "") // "covered in S5"
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function clamp01(n: number) {
  return Math.max(0, Math.min(1, isNaN(n) ? 0.5 : n));
}
