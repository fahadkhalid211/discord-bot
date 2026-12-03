import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { spawn } from "child_process";
import mammoth from "mammoth";
import JSZip from "jszip";
import { getDb, bumpKbVersion } from "./db";
import { kickSummaries } from "./summaries";
import { transcribeMediaFile, formatSeconds, findFfmpeg } from "./transcription";
import { chatCompletion, MODELS, parseJsonLoose } from "./groq";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const pdfParse = require("pdf-parse/lib/pdf-parse.js");

export const TEXT_EXT = ["txt", "md", "markdown", "csv", "json", "html", "htm"];
export const DOC_EXT = ["pdf", "docx", "pptx"];
export const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "gif"];
export const AUDIO_EXT = ["mp3", "wav", "m4a", "ogg", "flac", "aac", "opus"];
export const VIDEO_EXT = ["mp4", "mov", "mkv", "webm", "avi", "mpeg", "m4v"];
export const ALL_EXT = [...TEXT_EXT, ...DOC_EXT, ...IMAGE_EXT, ...AUDIO_EXT, ...VIDEO_EXT];

export interface ChunkEntry {
  content: string;
  timestampInfo?: string | null; // "04:10 - 05:02", "Page 3", "Slide 7"
}

export function fileTypeFor(ext: string): string {
  if (VIDEO_EXT.includes(ext)) return "video";
  if (AUDIO_EXT.includes(ext)) return "audio";
  if (IMAGE_EXT.includes(ext)) return "image";
  if (["md", "markdown"].includes(ext)) return "md";
  if (["htm", "html"].includes(ext)) return "html";
  return ext || "text";
}

// ---------------------------------------------------------------------------
// Chunking
// ---------------------------------------------------------------------------

/** Paragraph-aware chunking (~1000 chars) that keeps the nearest heading as context. */
export function chunkText(text: string, target = 1000, max = 1600): string[] {
  const cleaned = text
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/^(#{1,6}\s.*)$/gm, "\n$1\n") // markdown headings become their own paragraph
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!cleaned) return [];
  const paragraphs = cleaned.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

  const chunks: string[] = [];
  let current: string[] = [];
  let len = 0;
  let heading = "";
  let fresh = false; // true when `current` holds text not yet emitted

  const flush = () => {
    if (!current.length || !fresh) return;
    fresh = false;
    const body = current.join("\n\n");
    const withHeading = heading && !body.startsWith(heading) ? `${heading}\n${body}` : body;
    if (withHeading.trim().length > 30) chunks.push(withHeading.trim());
    const last = current[current.length - 1];
    current = last.length < 300 ? [last] : []; // small overlap for continuity
    len = current.join("").length;
  };

  for (let p of paragraphs) {
    const isHeading = /^#{1,6}\s/.test(p) || (p.length < 80 && !/[.!?:,]$/.test(p) && p.split("\n").length === 1);
    if (isHeading) {
      flush();
      current = [];
      len = 0;
      heading = p.replace(/^#+\s*/, "");
      continue;
    }
    // Hard-split giant paragraphs on sentences.
    while (p.length > max) {
      let cut = p.lastIndexOf(". ", max);
      if (cut < max * 0.4) cut = max;
      current.push(p.slice(0, cut + 1));
      fresh = true;
      flush();
      p = p.slice(cut + 1).trim();
    }
    current.push(p);
    fresh = true;
    len += p.length;
    if (len >= target) flush();
  }
  flush();
  return chunks;
}

// ---------------------------------------------------------------------------
// Extractors
// ---------------------------------------------------------------------------

async function extractPdf(buffer: Buffer): Promise<ChunkEntry[]> {
  const pages: string[] = [];
  await pdfParse(buffer, {
    pagerender: async (pageData: any) => {
      const tc = await pageData.getTextContent({ normalizeWhitespace: true });
      let lastY: number | null = null;
      let text = "";
      for (const item of tc.items) {
        const y = item.transform[5];
        text += lastY === null || Math.abs(y - lastY) < 2 ? (text && !text.endsWith(" ") ? " " : "") + item.str : "\n" + item.str;
        lastY = y;
      }
      pages.push(text);
      return text;
    },
  });

  const totalChars = pages.join("").replace(/\s/g, "").length;
  if (pages.length && totalChars / pages.length < 40) {
    throw new Error(
      "This PDF looks scanned (almost no selectable text). Export the pages as images (PNG/JPG) and upload those — images are read with AI vision."
    );
  }

  const entries: ChunkEntry[] = [];
  pages.forEach((page, i) => {
    // Re-join hard-wrapped lines into paragraphs.
    const text = page.replace(/([^\n.!?:])\n(?=[a-z])/g, "$1 ");
    for (const c of chunkText(text)) entries.push({ content: c, timestampInfo: `Page ${i + 1}` });
  });
  return entries;
}

async function extractPptx(buffer: Buffer): Promise<ChunkEntry[]> {
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/g)!.pop()) - Number(b.match(/\d+/g)!.pop()));

  const xmlText = (xml: string) =>
    Array.from(xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g))
      .map((p) => Array.from(p[1].matchAll(/<a:t>([^<]*)<\/a:t>/g)).map((t) => decodeXml(t[1])).join(""))
      .filter((l) => l.trim())
      .join("\n");

  const entries: ChunkEntry[] = [];
  for (const file of slideFiles) {
    const n = Number(file.match(/slide(\d+)\.xml$/)![1]);
    const slide = xmlText(await zip.file(file)!.async("string"));
    const notesFile = zip.file(`ppt/notesSlides/notesSlide${n}.xml`);
    const notes = notesFile ? xmlText(await notesFile.async("string")).replace(/^\d+$/m, "").trim() : "";
    const content = [slide, notes ? `Speaker notes: ${notes}` : ""].filter(Boolean).join("\n\n").trim();
    if (content.length > 15) entries.push({ content, timestampInfo: `Slide ${n}` });
  }
  return entries;
}

function decodeXml(s: string) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

function htmlToText(html: string) {
  return decodeXml(
    html
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<\/(p|div|h[1-6]|li|tr|br)>/gi, "\n\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
  );
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(findFfmpeg()!, args, { windowsHide: true });
    p.on("error", reject);
    p.on("close", (c) => (c === 0 ? resolve() : reject(new Error("ffmpeg failed"))));
  });
}

async function extractImage(filePath: string, ext: string): Promise<ChunkEntry[]> {
  let buffer = fs.readFileSync(filePath);
  let mime = ext === "jpg" ? "image/jpeg" : `image/${ext}`;

  // Groq accepts base64 images up to ~4MB; shrink large screenshots/photos first.
  if (buffer.length > 3 * 1024 * 1024 || ext === "gif") {
    const out = path.join(os.tmpdir(), `mentor-img-${crypto.randomUUID()}.jpg`);
    try {
      await runFfmpeg(["-hide_banner", "-loglevel", "error", "-y", "-i", filePath, "-frames:v", "1", "-vf", "scale='min(1800,iw)':-2", "-q:v", "4", out]);
      buffer = fs.readFileSync(out);
      mime = "image/jpeg";
    } finally {
      fs.rmSync(out, { force: true });
    }
  }

  const { content } = await chatCompletion({
    models: MODELS.vision(),
    temperature: 0.1,
    maxTokens: 2500,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text:
              "This image is part of an Airbnb / short-term-rental hosting course. " +
              "1) Transcribe ALL visible text exactly (keep numbers, prices, percentages, labels). " +
              "2) Then describe what the image shows — charts, screenshots of Airbnb/PriceLabs/etc. settings, checklists, diagrams, photos of rooms — " +
              "in enough detail that a student's question could be answered from your description alone. Plain text, no preamble.",
          },
          { type: "image_url", image_url: { url: `data:${mime};base64,${buffer.toString("base64")}` } },
        ],
      },
    ],
  });
  return chunkText(content).map((c) => ({ content: c, timestampInfo: "Image" }));
}

export async function extractMedia(filePathOrUrl: string, fileName: string, onProgress: (m: string) => void): Promise<ChunkEntry[]> {
  const t = await transcribeMediaFile(filePathOrUrl, fileName, onProgress);
  if (!t.fullText.trim()) throw new Error("No speech was detected in this recording.");

  // Group transcript segments into ~60-90s passages, each tagged with its time range.
  const entries: ChunkEntry[] = [];
  let buf: string[] = [];
  let start = 0;
  let end = 0;
  for (const s of t.segments) {
    if (!buf.length) start = s.start;
    buf.push(s.text);
    end = s.end;
    if (buf.join(" ").length >= 900) {
      entries.push({ content: buf.join(" "), timestampInfo: `${formatSeconds(start)} - ${formatSeconds(end)}` });
      buf = [];
    }
  }
  if (buf.length) entries.push({ content: buf.join(" "), timestampInfo: `${formatSeconds(start)} - ${formatSeconds(end)}` });
  return entries;
}

export async function extractFile(
  filePath: string,
  fileName: string,
  onProgress: (m: string) => void = () => {}
): Promise<ChunkEntry[]> {
  const ext = (fileName.split(".").pop() || "").toLowerCase();

  if (TEXT_EXT.includes(ext)) {
    const raw = fs.readFileSync(filePath, "utf-8");
    return chunkText(["html", "htm"].includes(ext) ? htmlToText(raw) : raw).map((c) => ({ content: c }));
  }
  if (ext === "docx") {
    const { value } = await mammoth.extractRawText({ buffer: fs.readFileSync(filePath) });
    return chunkText(value).map((c) => ({ content: c }));
  }
  if (ext === "pdf") return extractPdf(fs.readFileSync(filePath));
  if (ext === "pptx") return extractPptx(fs.readFileSync(filePath));
  if (IMAGE_EXT.includes(ext)) {
    onProgress("Reading image with AI vision…");
    return extractImage(filePath, ext);
  }
  if (AUDIO_EXT.includes(ext) || VIDEO_EXT.includes(ext)) return extractMedia(filePath, fileName, onProgress);

  throw new Error(`Unsupported file type: .${ext}. Supported: ${ALL_EXT.join(", ")}`);
}

// ---------------------------------------------------------------------------
// AI search hints ("doc2query"): makes keyword search behave semantically
// ---------------------------------------------------------------------------

export async function generateSearchHints(entries: ChunkEntry[], docTitle: string, onProgress?: (m: string) => void): Promise<string[]> {
  const hints: string[] = new Array(entries.length).fill("");
  const BATCH = 6;
  for (let i = 0; i < entries.length; i += BATCH) {
    onProgress?.(`Indexing for smart search (${Math.min(i + BATCH, entries.length)}/${entries.length})…`);
    const batch = entries.slice(i, i + BATCH);
    try {
      const { content } = await chatCompletion({
        models: MODELS.fast(),
        json: true,
        temperature: 0.2,
        maxTokens: 1500,
        messages: [
          {
            role: "system",
            content:
              "You index passages from an Airbnb hosting course so students' questions find them. For each passage write: 3 different questions a student might ask (in casual student language) that this passage answers, plus 6-10 keywords/synonyms (include related terms not in the text). Return JSON {\"items\":[{\"i\":1,\"hints\":\"q1? q2? q3? kw1, kw2, ...\"}]}",
          },
          {
            role: "user",
            content: `Lesson: ${docTitle}\n\n` + batch.map((e, j) => `PASSAGE ${j + 1}:\n${e.content.slice(0, 1200)}`).join("\n\n"),
          },
        ],
      });
      const parsed = parseJsonLoose<any>(content);
      for (const item of parsed.items || []) {
        const idx = Number(item.i) - 1;
        if (idx >= 0 && idx < batch.length) hints[i + idx] = String(item.hints || "").slice(0, 1000);
      }
    } catch (err) {
      console.warn("[ingest] search hints failed for a batch (search still works without them):", (err as Error).message);
    }
  }
  return hints;
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

export async function replaceChunks(documentId: string, moduleId: string | null, entries: ChunkEntry[], hints?: string[]) {
  const db = getDb();
  // Long imports can outlive their module or document (deleted or reset meanwhile).
  // Re-check both so we never write a dangling foreign key.
  const doc = await db.execute({ sql: "SELECT id FROM documents WHERE id = ?", args: [documentId] });
  if (!doc.rows.length) return; // document was removed while processing — nothing to save
  if (moduleId) {
    const mod = await db.execute({ sql: "SELECT id FROM modules WHERE id = ?", args: [moduleId] });
    if (!mod.rows.length) moduleId = null;
  }
  const stmts: Array<{ sql: string; args: any[] }> = [{ sql: "DELETE FROM chunks WHERE document_id = ?", args: [documentId] }];
  entries.forEach((e, i) => {
    stmts.push({
      sql: "INSERT INTO chunks (id, document_id, module_id, content, timestamp_info, keywords) VALUES (?, ?, ?, ?, ?, ?)",
      args: ["chk_" + crypto.randomUUID(), documentId, moduleId, e.content, e.timestampInfo || null, hints?.[i] || null],
    });
  });
  const chars = entries.reduce((n, e) => n + e.content.length, 0);
  // content_updated_at: answers built from the old text of this document stop being reused.
  stmts.push({
    // summary = NULL: the old summary described the old text; kickSummaries() writes a new one.
    sql: "UPDATE documents SET char_count = ?, module_id = ?, content_updated_at = datetime('now'), summary = NULL WHERE id = ?",
    args: [chars, moduleId, documentId],
  });
  await db.batch(stmts, "write");
  await bumpKbVersion();
}

export async function createDocument(params: {
  moduleId: string | null;
  title: string;
  fileName: string;
  fileType: string;
  status?: string;
  sourceUrl?: string | null;
}) {
  const id = "doc_" + crypto.randomUUID();
  await getDb().execute({
    sql: "INSERT INTO documents (id, module_id, title, file_type, file_name, status, progress, source_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    args: [id, params.moduleId, params.title, params.fileType, params.fileName, params.status || "processing", "Queued…", params.sourceUrl || null],
  });
  return id;
}

export async function setDocumentProgress(id: string, progress: string) {
  await getDb().execute({ sql: "UPDATE documents SET progress = ? WHERE id = ?", args: [progress, id] });
}

export async function setDocumentError(id: string, err: unknown) {
  await getDb().execute({
    sql: "UPDATE documents SET status = 'error', progress = NULL, error = ? WHERE id = ?",
    args: [String((err as any)?.message || err).slice(0, 500), id],
  });
}

/** Generate search hints, save chunks, and mark document ready. */
export async function finalizeDocumentChunks(
  documentId: string,
  entries: ChunkEntry[],
  moduleId: string | null,
  title: string,
  progress: (m: string) => void
) {
  if (!entries.length) throw new Error("No readable content found in this file.");
  const hints = process.env.DISABLE_SEARCH_HINTS === "true" ? undefined : await generateSearchHints(entries, title, progress);
  await replaceChunks(documentId, moduleId, entries, hints);
  await getDb().execute({ sql: "UPDATE documents SET status = 'ready', progress = NULL, error = NULL WHERE id = ?", args: [documentId] });
  kickSummaries();
}

/** Background job: extract → AI search hints → store. Deletes the temp file when done. */
export async function processUploadedFile(documentId: string, tempPath: string, fileName: string, moduleId: string | null, title: string) {
  try {
    // Deleted while it waited in the queue: don't spend time (and Groq quota) transcribing it.
    const exists = await getDb().execute({ sql: "SELECT id FROM documents WHERE id = ?", args: [documentId] });
    if (!exists.rows.length) return;
    const progress = (m: string) => void setDocumentProgress(documentId, m).catch(() => {});
    progress("Extracting content…");
    const entries = await extractFile(tempPath, fileName, progress);
    await finalizeDocumentChunks(documentId, entries, moduleId, title, progress);
    console.log(`[ingest] ${fileName}: ${entries.length} sections indexed`);
  } catch (err: any) {
    console.error(`[ingest] ${fileName} failed:`, err);
    await setDocumentError(documentId, err).catch((e) => console.error("[ingest] could not record error:", e));
  } finally {
    fs.rm(tempPath, { force: true }, () => {});
    await getDb()
      .execute({ sql: "UPDATE documents SET upload_path = NULL WHERE id = ?", args: [documentId] })
      .catch(() => {});
  }
}

/** Add typed/pasted content (notes, FAQs, mentor answers) straight into the knowledge base. */
export async function ingestText(params: { moduleId: string | null; title: string; text: string; fileType?: string }) {
  const id = await createDocument({
    moduleId: params.moduleId,
    title: params.title,
    fileName: params.fileType === "mentor_faq" ? "Mentor answer" : "Written note",
    fileType: params.fileType || "note",
    status: "processing",
  });
  const entries = chunkText(params.text).map((c) => ({ content: c }));
  if (!entries.length) entries.push({ content: params.text.trim() });
  const hints = process.env.DISABLE_SEARCH_HINTS === "true" ? undefined : await generateSearchHints(entries, params.title);
  await replaceChunks(id, params.moduleId, entries, hints);
  await getDb().execute({ sql: "UPDATE documents SET status = 'ready', progress = NULL WHERE id = ?", args: [id] });
  kickSummaries();
  return { documentId: id, chunkCount: entries.length };
}
