import { createClient, Client } from "@libsql/client";
import { numberFromTitle } from "./moduleOrder";

let dbInstance: Client | null = null;
let initPromise: Promise<void> | null = null;

export function getDb(): Client {
  if (!dbInstance) {
    const url = process.env.DATABASE_URL || "file:./mentor.db";
    const authToken = process.env.DATABASE_AUTH_TOKEN || undefined;
    // Local SQLite files never need an auth token; passing one is harmless but confusing.
    dbInstance = createClient({ url, authToken: url.startsWith("file:") ? undefined : authToken });
    if (url.startsWith("file:")) {
      void dbInstance.execute("PRAGMA busy_timeout = 5000;").catch(() => {});
    }
  }
  return dbInstance;
}

export const DEFAULT_MENTOR_PROMPT = `You are the mentor of an Airbnb hosting coaching program, answering your students in the community Discord.
Write the way you would talk to a student on a quick call:
- Warm, direct and practical. Short paragraphs. No corporate fluff, no "Great question!" openers every time.
- Explain the *why*, then give concrete steps, numbers or examples they can apply to their listing today.
- When the course covers it, point them to the exact module/lesson so they can rewatch it.
- If something depends on their market, local regulations or personal situation, say so honestly and tell them what to check.`;

/** Run schema creation + lightweight migrations once per process. */
export function initDb(): Promise<void> {
  if (!initPromise) {
    initPromise = runInit().catch((err) => {
      initPromise = null; // allow retry on next request
      throw err;
    });
  }
  return initPromise;
}

async function addColumnIfMissing(db: Client, table: string, column: string, definition: string) {
  const info = await db.execute(`PRAGMA table_info(${table});`);
  if (!info.rows.some((r) => String(r.name) === column)) {
    await db.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

async function runInit() {
  const db = getDb();
  const url = process.env.DATABASE_URL || "file:./mentor.db";
  if (url.startsWith("file:")) {
    await db.execute("PRAGMA journal_mode = WAL;");
    await db.execute("PRAGMA busy_timeout = 5000;");
  }

  await db.batch(
    [
      `CREATE TABLE IF NOT EXISTS modules (
        id TEXT PRIMARY KEY,
        module_number INTEGER,
        title TEXT NOT NULL,
        description TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );`,
      `CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        module_id TEXT,
        title TEXT NOT NULL,
        file_type TEXT NOT NULL,
        file_name TEXT,
        char_count INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (module_id) REFERENCES modules(id) ON DELETE SET NULL
      );`,
      `CREATE TABLE IF NOT EXISTS chunks (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL,
        module_id TEXT,
        content TEXT NOT NULL,
        timestamp_info TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
      );`,
      `CREATE TABLE IF NOT EXISTS questions (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        user_name TEXT,
        channel_id TEXT,
        thread_id TEXT,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        confidence_score REAL DEFAULT 1.0,
        is_flagged INTEGER DEFAULT 0,
        flag_reason TEXT,
        referenced_modules TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );`,
      `CREATE TABLE IF NOT EXISTS mentor_reviews (
        id TEXT PRIMARY KEY,
        question_id TEXT NOT NULL,
        mentor_notes TEXT,
        mentor_answer TEXT,
        status TEXT DEFAULT 'pending',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
      );`,
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );`,
    ],
    "write"
  );

  // --- Migrations (safe to re-run) ---
  await addColumnIfMissing(db, "chunks", "keywords", "TEXT"); // AI-generated search hints (doc2query)
  await addColumnIfMissing(db, "documents", "summary", "TEXT");
  await addColumnIfMissing(db, "documents", "status", "TEXT DEFAULT 'ready'"); // processing | ready | error
  await addColumnIfMissing(db, "documents", "error", "TEXT");
  await addColumnIfMissing(db, "documents", "progress", "TEXT");
  await addColumnIfMissing(db, "documents", "source_url", "TEXT"); // e.g. gdrive:<fileId> for deduplication/retry
  await addColumnIfMissing(db, "questions", "standalone_question", "TEXT"); // follow-up rewritten as full question
  await addColumnIfMissing(db, "questions", "topic", "TEXT"); // short topic label for "common questions"
  await addColumnIfMissing(db, "questions", "intent", "TEXT");
  await addColumnIfMissing(db, "questions", "source", "TEXT"); // message | slash
  await addColumnIfMissing(db, "questions", "feedback", "INTEGER"); // 1 = helpful, -1 = not helpful
  await addColumnIfMissing(db, "questions", "bot_message_id", "TEXT");
  // Forgetting deleted content: which documents an answer was built from, when a document's
  // content last changed, and which FAQ document a mentor answer was saved as ('none' = not saved).
  await addColumnIfMissing(db, "questions", "source_document_ids", "TEXT"); // JSON array
  await addColumnIfMissing(db, "documents", "content_updated_at", "DATETIME");
  await addColumnIfMissing(db, "mentor_reviews", "faq_document_id", "TEXT");
  // Every Discord message an answer was sent as ([{c: channelId, m: messageId}]), so admins can edit it later.
  await addColumnIfMissing(db, "questions", "bot_messages", "TEXT");
  await addColumnIfMissing(db, "questions", "answer_edited_at", "DATETIME");
  await addColumnIfMissing(db, "mentor_reviews", "discord_messages", "TEXT");
  await addColumnIfMissing(db, "mentor_reviews", "answer_edited_at", "DATETIME");
  await addColumnIfMissing(db, "documents", "upload_path", "TEXT"); // uploaded file waiting to be processed

  // Modules created with "Module 3" in the title but no number: fill the number in, so they sort
  // in course order and the bot names them correctly.
  const unnumbered = await db.execute("SELECT id, title FROM modules WHERE module_number IS NULL");
  for (const m of unnumbered.rows) {
    const n = numberFromTitle(m.title);
    if (n !== null) await db.execute({ sql: "UPDATE modules SET module_number = ? WHERE id = ?", args: [n, String(m.id)] });
  }

  await db.batch(
    [
      `CREATE INDEX IF NOT EXISTS idx_questions_thread ON questions(thread_id, created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_questions_created ON questions(created_at);`,
      `CREATE INDEX IF NOT EXISTS idx_questions_botmsg ON questions(bot_message_id);`,
      `CREATE INDEX IF NOT EXISTS idx_chunks_document ON chunks(document_id);`,
      { sql: `INSERT OR IGNORE INTO settings (key, value) VALUES ('mentor_prompt', ?);`, args: [DEFAULT_MENTOR_PROMPT] },
      `INSERT OR IGNORE INTO settings (key, value) VALUES ('confidence_threshold', '0.70');`,
      `INSERT OR IGNORE INTO settings (key, value) VALUES ('writing_samples', '');`,
      `INSERT OR IGNORE INTO settings (key, value) VALUES ('kb_version', '1');`,
      // Answers recorded before source tracking existed can't be checked, so they're only
      // reused if nothing was removed after them. Starts "now" on first run to be safe.
      `INSERT OR IGNORE INTO settings (key, value) VALUES ('kb_last_removal_at', datetime('now'));`,
    ],
    "write"
  );
}

export async function getSetting(key: string, fallback = ""): Promise<string> {
  const res = await getDb().execute({ sql: "SELECT value FROM settings WHERE key = ?", args: [key] });
  const v = res.rows[0]?.value;
  return v === undefined || v === null ? fallback : String(v);
}

export async function setSetting(key: string, value: string) {
  await getDb().execute({
    sql: "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;",
    args: [key, value],
  });
}

/**
 * Bump whenever chunks/modules/documents change so every process
 * (dashboard server + gateway bot) rebuilds its in-memory search index.
 */
export async function bumpKbVersion() {
  await getDb().execute(
    "UPDATE settings SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'kb_version';"
  );
}

/**
 * Call when knowledge is deleted or replaced. Earlier bot answers and mentor answers that can't
 * be traced to still-current documents stop being reused (see assistant.ts), so the bot can't
 * repeat removed content through conversation history.
 */
export async function markKnowledgeRemoved() {
  await getDb().execute(
    "INSERT INTO settings (key, value) VALUES ('kb_last_removal_at', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value;"
  );
  await bumpKbVersion();
}
