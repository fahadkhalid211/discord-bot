import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { getDb, bumpKbVersion } from "./db";
import {
  ALL_EXT,
  AUDIO_EXT,
  VIDEO_EXT,
  createDocument,
  extractFile,
  extractMedia,
  fileTypeFor,
  finalizeDocumentChunks,
  setDocumentError,
  setDocumentProgress,
} from "./ingestion";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const MIME_TO_EXT: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-matroska": "mkv",
  "video/x-msvideo": "avi",
  "video/mpeg": "mpeg",
  "video/x-m4v": "m4v",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
  "audio/flac": "flac",
  "audio/aac": "aac",
  "audio/opus": "opus",
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.google-apps.document": "docx",
  "application/vnd.google-apps.presentation": "pptx",
  "application/vnd.google-apps.spreadsheet": "csv",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "text/html": "html",
  "application/json": "json",
};

export interface DriveFileItem {
  id: string;
  name: string;
  fileName: string;
  title: string;
  mimeType: string;
  ext: string;
  fileType: string;
  sizeBytes: number;
  folderId: string;
  folderName: string;
  supported: boolean;
  alreadyImported?: boolean;
  sourceUrl: string;
}

export interface DriveFolderSummary {
  id: string;
  name: string;
  parentPath: string;
  isDone: boolean;
  files: DriveFileItem[];
}

export interface DriveScanResult {
  rootTitle: string;
  rootId: string;
  kind: "folder" | "file";
  folders: DriveFolderSummary[];
  totalFiles: number;
  supportedFiles: number;
  totalBytes: number;
}

// ---------------------------------------------------------------------------
// URL parsing & HTML metadata extraction
// ---------------------------------------------------------------------------

export function parseGoogleDriveUrl(input: string): {
  kind: "folder" | "file" | "gdoc" | "gslides" | "gsheet";
  id: string;
} {
  const raw = input.trim();
  if (/^[a-zA-Z0-9_-]{20,}$/.test(raw)) {
    return { kind: "folder", id: raw };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("Please paste a valid Google Drive URL.");
  }

  const host = parsed.hostname.toLowerCase();
  if (!host.includes("drive.google.com") && !host.includes("docs.google.com")) {
    throw new Error("URL must be a Google Drive or Google Docs link.");
  }

  const p = parsed.pathname;
  const folderMatch = p.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch) return { kind: "folder", id: folderMatch[1] };

  if (p.includes("/embeddedfolderview")) {
    const id = parsed.searchParams.get("id");
    if (id) return { kind: "folder", id };
  }

  const docMatch = p.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (docMatch) return { kind: "gdoc", id: docMatch[1] };

  const slidesMatch = p.match(/\/presentation\/d\/([a-zA-Z0-9_-]+)/);
  if (slidesMatch) return { kind: "gslides", id: slidesMatch[1] };

  const sheetMatch = p.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (sheetMatch) return { kind: "gsheet", id: sheetMatch[1] };

  const fileMatch = p.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (fileMatch) return { kind: "file", id: fileMatch[1] };

  const idParam = parsed.searchParams.get("id");
  if (idParam) return { kind: "file", id: idParam };

  throw new Error("Could not find a folder or file ID in that Google Drive link.");
}

function decodeJsSingleQuotedString(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = s[++i];
    if (next === undefined) break;
    if (next === "x") {
      out += String.fromCharCode(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (next === "u") {
      out += String.fromCharCode(parseInt(s.slice(i + 1, i + 5), 16));
      i += 4;
    } else if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else out += next;
  }
  return out;
}

function resolveExtension(name: string, mimeType: string): string {
  const fromName = (name.includes(".") ? name.split(".").pop() || "" : "").toLowerCase();
  if (fromName && ALL_EXT.includes(fromName)) return fromName;
  return MIME_TO_EXT[mimeType] || fromName || "";
}

function cleanLessonTitle(name: string, folderName: string): string {
  const base = name.replace(/\.[^/.]+$/, "").replace(/[_]+/g, " ").trim();
  // Prefix numeric-only lesson names like "1" or "1_2" with the module folder context
  if (/^\d+(?:\s+\d+)?$/.test(base) && folderName) {
    const mod = parseModuleFromFolderName(folderName);
    const label = mod.moduleNumber !== null ? `Module ${mod.moduleNumber}` : folderName.trim();
    return `${label} - Lesson ${base}`;
  }
  return base || name;
}

export function parseModuleFromFolderName(folderName: string): { moduleNumber: number | null; title: string } {
  const cleaned = folderName
    .replace(/\b(done|final|edited|complete|completed)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  const numMatch = cleaned.match(/module\s*#?(\d+)/i);
  const moduleNumber = numMatch ? Number(numMatch[1]) : null;
  return {
    moduleNumber,
    title: cleaned || folderName.trim(),
  };
}

export function driveDownloadUrl(fileId: string, mimeType = ""): string {
  if (mimeType === "application/vnd.google-apps.document") {
    return `https://docs.google.com/document/d/${fileId}/export?format=docx`;
  }
  if (mimeType === "application/vnd.google-apps.presentation") {
    return `https://docs.google.com/presentation/d/${fileId}/export/pptx`;
  }
  if (mimeType === "application/vnd.google-apps.spreadsheet") {
    return `https://docs.google.com/spreadsheets/d/${fileId}/export?format=csv`;
  }
  return `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
}

async function fetchFolderEntries(folderId: string): Promise<{
  folderTitle: string;
  entries: Array<{ id: string; name: string; mimeType: string; sizeBytes: number }>;
}> {
  const res = await fetch(`https://drive.google.com/drive/folders/${folderId}`, {
    headers: { "User-Agent": BROWSER_UA },
  });
  if (!res.ok) {
    throw new Error(`Google Drive returned ${res.status}. Make sure the folder link is shared publicly.`);
  }
  if (res.url.includes("accounts.google.com")) {
    throw new Error("This Google Drive folder is private. Change sharing to 'Anyone with the link can view'.");
  }

  const html = await res.text();
  const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
  const folderTitle = (titleMatch?.[1] || "Google Drive Folder")
    .replace(/\s*[–-]\s*Google Drive\s*$/i, "")
    .trim();

  const ivdMatch = html.match(/window\['_DRIVE_ivd'\]\s*=\s*'((?:\\.|[^'\\])*)'/);
  if (!ivdMatch) {
    if (html.includes("ServiceLogin") && !html.includes("data-id=")) {
      throw new Error("This Google Drive folder is private. Change sharing to 'Anyone with the link can view'.");
    }
    return { folderTitle, entries: [] };
  }

  const parsed = JSON.parse(decodeJsSingleQuotedString(ivdMatch[1]));
  const rawItems: any[] = Array.isArray(parsed?.[0]) ? parsed[0] : [];

  const entries = rawItems
    .filter((it) => Array.isArray(it) && it[0] && it[2])
    .map((it) => ({
      id: String(it[0]),
      name: String(it[2]),
      mimeType: String(it[3] || "application/octet-stream"),
      sizeBytes: Number(it[13] || 0),
    }));

  return { folderTitle, entries };
}

function buildFileItem(
  raw: { id: string; name: string; mimeType: string; sizeBytes: number },
  folderId: string,
  folderName: string,
  importedSet: Set<string>
): DriveFileItem {
  const ext = resolveExtension(raw.name, raw.mimeType);
  const supported = ext !== "" && ALL_EXT.includes(ext);
  const fileName = ext && !raw.name.toLowerCase().endsWith(`.${ext}`) ? `${raw.name}.${ext}` : raw.name;
  const sourceUrl = `gdrive:${raw.id}`;

  return {
    id: raw.id,
    name: raw.name,
    fileName,
    title: cleanLessonTitle(raw.name, folderName),
    mimeType: raw.mimeType,
    ext,
    fileType: supported ? fileTypeFor(ext) : "unsupported",
    sizeBytes: raw.sizeBytes,
    folderId,
    folderName,
    supported,
    alreadyImported: importedSet.has(sourceUrl),
    sourceUrl,
  };
}

/** Scan a public Google Drive folder (including nested subfolders) or a single file link. */
export async function scanGoogleDriveUrl(url: string): Promise<DriveScanResult> {
  const parsed = parseGoogleDriveUrl(url);

  // Check which Drive files are already imported & not errored
  const existing = await getDb().execute(
    "SELECT source_url FROM documents WHERE source_url LIKE 'gdrive:%' AND COALESCE(status, 'ready') != 'error'"
  );
  const importedSet = new Set(existing.rows.map((r) => String(r.source_url)));

  if (parsed.kind !== "folder") {
    const mimeByKind: Record<string, string> = {
      gdoc: "application/vnd.google-apps.document",
      gslides: "application/vnd.google-apps.presentation",
      gsheet: "application/vnd.google-apps.spreadsheet",
      file: "",
    };
    let mimeType = mimeByKind[parsed.kind] || "";
    let name = `drive-file-${parsed.id}`;
    let sizeBytes = 0;

    const dlUrl = driveDownloadUrl(parsed.id, mimeType);
    const ctrl = new AbortController();
    const res = await fetch(dlUrl, { headers: { "User-Agent": BROWSER_UA }, signal: ctrl.signal });
    if (!res.ok || res.url.includes("accounts.google.com")) {
      ctrl.abort();
      throw new Error("File is private or unavailable. Set sharing to 'Anyone with the link can view'.");
    }
    const cd = res.headers.get("content-disposition") || "";
    const fnStar = cd.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const fnPlain = cd.match(/filename="([^"]+)"/i)?.[1];
    if (fnStar) name = decodeURIComponent(fnStar);
    else if (fnPlain) name = fnPlain;

    const ct = res.headers.get("content-type")?.split(";")[0]?.trim() || "";
    if (!mimeType && ct && ct !== "text/html") mimeType = ct;
    sizeBytes = Number(res.headers.get("content-length") || 0);
    ctrl.abort();

    if (ct === "text/html" && parsed.kind === "file") {
      throw new Error("Could not read this file directly from Google Drive. Make sure it is shared publicly.");
    }

    const item = buildFileItem({ id: parsed.id, name, mimeType, sizeBytes }, parsed.id, "Single File", importedSet);
    return {
      rootTitle: item.title,
      rootId: parsed.id,
      kind: "file",
      folders: [
        {
          id: parsed.id,
          name: "Single File",
          parentPath: "",
          isDone: false,
          files: [item],
        },
      ],
      totalFiles: 1,
      supportedFiles: item.supported ? 1 : 0,
      totalBytes: item.sizeBytes,
    };
  }

  const folders: DriveFolderSummary[] = [];
  const visited = new Set<string>();

  async function walk(folderId: string, folderName: string, parentPath: string, depth: number) {
    if (visited.has(folderId) || depth > 4) return;
    visited.add(folderId);

    const { folderTitle, entries } = await fetchFolderEntries(folderId);
    const displayName = depth === 0 ? folderTitle : folderName;
    const subFolders = entries.filter((e) => e.mimeType === "application/vnd.google-apps.folder");
    const files = entries
      .filter((e) => e.mimeType !== "application/vnd.google-apps.folder")
      .map((e) => buildFileItem(e, folderId, displayName, importedSet));

    if (files.length > 0 || depth > 0) {
      folders.push({
        id: folderId,
        name: displayName,
        parentPath,
        isDone: /\bdone\b/i.test(displayName),
        files,
      });
    }

    const nextPath = parentPath ? `${parentPath} / ${displayName}` : displayName;
    for (let i = 0; i < subFolders.length; i += 6) {
      await Promise.all(
        subFolders.slice(i, i + 6).map((sf) => walk(sf.id, sf.name, nextPath, depth + 1))
      );
    }
  }

  const rootInfo = await fetchFolderEntries(parsed.id);
  const rootTitle = rootInfo.folderTitle;
  const rootSubFolders = rootInfo.entries.filter((e) => e.mimeType === "application/vnd.google-apps.folder");
  const rootFiles = rootInfo.entries
    .filter((e) => e.mimeType !== "application/vnd.google-apps.folder")
    .map((e) => buildFileItem(e, parsed.id, rootTitle, importedSet));

  visited.add(parsed.id);
  if (rootFiles.length > 0) {
    folders.push({
      id: parsed.id,
      name: rootTitle,
      parentPath: "",
      isDone: false,
      files: rootFiles,
    });
  }

  for (let i = 0; i < rootSubFolders.length; i += 6) {
    await Promise.all(
      rootSubFolders.slice(i, i + 6).map((sf) => walk(sf.id, sf.name, rootTitle, 1))
    );
  }

  // Keep folder order natural (Module 1, Module 1 done, Module 2, ...)
  folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));

  const allFiles = folders.flatMap((f) => f.files);
  return {
    rootTitle,
    rootId: parsed.id,
    kind: "folder",
    folders,
    totalFiles: allFiles.length,
    supportedFiles: allFiles.filter((f) => f.supported).length,
    totalBytes: allFiles.reduce((s, f) => s + f.sizeBytes, 0),
  };
}

// ---------------------------------------------------------------------------
// Background sequential queue for importing Drive files
// ---------------------------------------------------------------------------

export interface DriveImportJob {
  documentId: string;
  fileId: string;
  fileName: string;
  title: string;
  mimeType: string;
  ext: string;
  moduleId: string | null;
}

interface DriveQueueState {
  jobs: DriveImportJob[];
  activeId: string | null;
  running: boolean;
  cancelled: boolean;
}

const g = globalThis as unknown as { __gdriveQueue?: DriveQueueState };
const queue: DriveQueueState =
  g.__gdriveQueue || (g.__gdriveQueue = { jobs: [], activeId: null, running: false, cancelled: false });

export function getDriveQueueStatus() {
  return {
    running: queue.running,
    activeDocumentId: queue.activeId,
    queuedCount: queue.jobs.length,
  };
}

export async function cancelDriveQueue() {
  queue.cancelled = true;
  const pending = queue.jobs.splice(0, queue.jobs.length);
  if (pending.length) {
    const db = getDb();
    await db.batch(
      pending.map((j) => ({
        sql: "UPDATE documents SET status = 'error', progress = NULL, error = 'Cancelled by user' WHERE id = ?",
        args: [j.documentId],
      })),
      "write"
    );
  }
  return { cancelledCount: pending.length };
}

function parseDriveHtmlError(html: string): { retryUrl?: string; message: string } {
  const title = (html.match(/<title>([^<]+)<\/title>/i)?.[1] || "").trim();
  if (/quota exceeded/i.test(title) || /too many users have viewed or downloaded/i.test(html)) {
    return {
      message:
        "Google Drive 24-hour download quota exceeded for this file. Wait up to 24 hours, or copy/download the files with your Google account and upload them (or extracted MP3s) directly.",
    };
  }
  if (/accounts\.google\.com|ServiceLogin/i.test(html)) {
    return {
      message: "Google Drive requires sign-in for this file. Set sharing to 'Anyone with the link can view'.",
    };
  }
  // If Google Drive returned a virus-scan confirmation HTML form with confirm/uuid inputs, reconstruct the download URL
  const action = html.match(/action="(https:\/\/drive\.usercontent\.google\.com\/download[^"]*)"/i)?.[1];
  const uuid = html.match(/name="uuid"\s+value="([^"]+)"/i)?.[1];
  const confirm = html.match(/name="confirm"\s+value="([^"]+)"/i)?.[1] || "t";
  const id = html.match(/name="id"\s+value="([^"]+)"/i)?.[1];
  if (action && id && uuid) {
    return {
      retryUrl: `${action.replace(/&amp;/g, "&")}?id=${encodeURIComponent(id)}&export=download&confirm=${encodeURIComponent(confirm)}&uuid=${encodeURIComponent(uuid)}`,
      message: "Confirmation required",
    };
  }
  return {
    message: title
      ? `Google Drive returned "${title}" instead of the file (it may be restricted or quota-limited).`
      : "Google Drive returned an HTML warning instead of the file (it may be restricted or quota-limited).",
  };
}

async function resolveDownloadUrl(url: string, ext: string): Promise<string> {
  if (ext === "html" || ext === "htm") return url;
  const ctrl = new AbortController();
  const res = await fetch(url, { headers: { "User-Agent": BROWSER_UA }, signal: ctrl.signal });
  if (!res.ok) {
    ctrl.abort();
    throw new Error(`Google Drive download failed (${res.status})`);
  }
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("text/html")) {
    ctrl.abort();
    return url;
  }
  const html = await res.text();
  const parsed = parseDriveHtmlError(html);
  if (parsed.retryUrl) return parsed.retryUrl;
  throw new Error(parsed.message);
}

async function downloadDriveFileToTemp(url: string, ext: string, onProgress: (m: string) => void): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": BROWSER_UA } });
  if (!res.ok || !res.body) {
    throw new Error(`Google Drive download failed (${res.status})`);
  }
  const ct = res.headers.get("content-type") || "";
  if (ct.includes("text/html") && ext !== "html" && ext !== "htm") {
    const html = await res.text();
    const parsed = parseDriveHtmlError(html);
    if (parsed.retryUrl) {
      return downloadDriveFileToTemp(parsed.retryUrl, ext, onProgress);
    }
    throw new Error(parsed.message);
  }

  const tempPath = path.join(os.tmpdir(), `mentor-gdrive-${crypto.randomUUID()}.${ext}`);
  const totalBytes = Number(res.headers.get("content-length") || 0);
  let downloaded = 0;
  let lastReported = 0;

  const nodeStream = Readable.fromWeb(res.body as any);
  nodeStream.on("data", (chunk: Buffer) => {
    downloaded += chunk.length;
    if (totalBytes > 0 && downloaded - lastReported > 10 * 1024 * 1024) {
      lastReported = downloaded;
      const pct = Math.min(99, Math.round((downloaded / totalBytes) * 100));
      onProgress(`Downloading from Drive (${pct}%)…`);
    }
  });

  await pipeline(nodeStream, fs.createWriteStream(tempPath));
  return tempPath;
}

async function runOneDriveJob(job: DriveImportJob) {
  const progress = (m: string) => void setDocumentProgress(job.documentId, m).catch(() => {});
  const baseUrl = driveDownloadUrl(job.fileId, job.mimeType);
  const isMedia = AUDIO_EXT.includes(job.ext) || VIDEO_EXT.includes(job.ext);
  let tempPath: string | null = null;

  try {
    const directUrl = await resolveDownloadUrl(baseUrl, job.ext);
    let entries;
    if (isMedia) {
      // Stream audio directly out of Google Drive with ffmpeg first to avoid downloading multi-GB video files
      try {
        progress("Streaming audio from Google Drive…");
        entries = await extractMedia(directUrl, job.fileName, progress);
      } catch (streamErr: any) {
        // Only fall back to temp download for non-Groq errors (e.g., ffmpeg couldn't seek remote container)
        const msg = String(streamErr?.message || "");
        if (!msg.includes("Streaming audio extraction failed")) {
          throw streamErr;
        }
        progress("Downloading video to temp storage…");
        tempPath = await downloadDriveFileToTemp(directUrl, job.ext, progress);
        entries = await extractMedia(tempPath, job.fileName, progress);
      }
    } else {
      progress("Downloading from Google Drive…");
      tempPath = await downloadDriveFileToTemp(directUrl, job.ext, progress);
      progress("Extracting content…");
      entries = await extractFile(tempPath, job.fileName, progress);
    }

    await finalizeDocumentChunks(job.documentId, entries, job.moduleId, job.title, progress);
    console.log(`[gdrive] ${job.fileName}: ${entries.length} sections indexed`);
  } catch (err: any) {
    console.error(`[gdrive] ${job.fileName} failed:`, err);
    await setDocumentError(job.documentId, err);
  } finally {
    if (tempPath) {
      fs.rm(tempPath, { force: true }, () => {});
    }
  }
}

async function drainDriveQueue() {
  if (queue.running) return;
  queue.running = true;
  queue.cancelled = false;

  try {
    while (queue.jobs.length > 0 && !queue.cancelled) {
      const next = queue.jobs.shift()!;
      queue.activeId = next.documentId;
      await runOneDriveJob(next);
      queue.activeId = null;
    }
  } finally {
    queue.running = false;
    queue.activeId = null;
  }
}

/** Resolve or create module rows for Drive folders, create queued document rows, and start background worker. */
export async function enqueueDriveImports(params: {
  items: Array<{
    id: string;
    fileName: string;
    title: string;
    mimeType: string;
    ext: string;
    folderName: string;
  }>;
  moduleId?: string | null;
  autoCreateModules?: boolean;
}) {
  const db = getDb();
  const existingModulesRes = await db.execute("SELECT id, module_number, title FROM modules");
  const existingModules = existingModulesRes.rows.map((r) => ({
    id: String(r.id),
    moduleNumber: r.module_number !== null && r.module_number !== undefined ? Number(r.module_number) : null,
    title: String(r.title),
  }));

  let modulesCreated = 0;
  const folderModuleCache = new Map<string, string | null>();

  async function resolveModuleId(folderName: string): Promise<string | null> {
    if (params.moduleId) return params.moduleId;
    if (!params.autoCreateModules) return null;
    if (folderModuleCache.has(folderName)) return folderModuleCache.get(folderName)!;

    const parsed = parseModuleFromFolderName(folderName);
    const match = existingModules.find(
      (m) =>
        (parsed.moduleNumber !== null && m.moduleNumber === parsed.moduleNumber) ||
        m.title.toLowerCase() === parsed.title.toLowerCase()
    );
    if (match) {
      folderModuleCache.set(folderName, match.id);
      return match.id;
    }

    const modId = "mod_" + crypto.randomUUID();
    await db.execute({
      sql: "INSERT INTO modules (id, module_number, title, description) VALUES (?, ?, ?, ?)",
      args: [modId, parsed.moduleNumber, parsed.title, "Imported from Google Drive"],
    });
    existingModules.push({ id: modId, moduleNumber: parsed.moduleNumber, title: parsed.title });
    modulesCreated++;
    folderModuleCache.set(folderName, modId);
    return modId;
  }

  // Skip items already ready or currently processing
  const existingDocs = await db.execute(
    "SELECT source_url FROM documents WHERE source_url LIKE 'gdrive:%' AND COALESCE(status, 'ready') != 'error'"
  );
  const skipUrls = new Set(existingDocs.rows.map((r) => String(r.source_url)));

  let queuedCount = 0;
  let skippedCount = 0;

  for (const item of params.items) {
    if (!ALL_EXT.includes(item.ext)) {
      skippedCount++;
      continue;
    }
    const sourceUrl = `gdrive:${item.id}`;
    if (skipUrls.has(sourceUrl)) {
      skippedCount++;
      continue;
    }
    skipUrls.add(sourceUrl);

    const moduleId = await resolveModuleId(item.folderName);
    const documentId = await createDocument({
      moduleId,
      title: item.title,
      fileName: item.fileName,
      fileType: fileTypeFor(item.ext),
      status: "processing",
      sourceUrl,
    });
    await setDocumentProgress(documentId, "Queued (Google Drive)…");

    queue.jobs.push({
      documentId,
      fileId: item.id,
      fileName: item.fileName,
      title: item.title,
      mimeType: item.mimeType,
      ext: item.ext,
      moduleId,
    });
    queuedCount++;
  }

  if (modulesCreated > 0) await bumpKbVersion();
  if (queuedCount > 0) void drainDriveQueue();

  return { queuedCount, skippedCount, modulesCreated };
}

/** Retry a failed Google Drive document row in-place. */
export async function retryDriveDocument(documentId: string) {
  const db = getDb();
  const res = await db.execute({
    sql: "SELECT id, module_id, title, file_name, source_url FROM documents WHERE id = ?",
    args: [documentId],
  });
  const row = res.rows[0];
  if (!row) throw new Error("Document not found");
  const sourceUrl = String(row.source_url || "");
  if (!sourceUrl.startsWith("gdrive:")) {
    throw new Error("Only Google Drive items can be retried automatically.");
  }

  const fileId = sourceUrl.slice("gdrive:".length);
  const fileName = String(row.file_name || "video.mp4");
  const ext = (fileName.split(".").pop() || "mp4").toLowerCase();

  await db.execute({
    sql: "UPDATE documents SET status = 'processing', error = NULL, progress = 'Queued (retry)…' WHERE id = ?",
    args: [documentId],
  });

  queue.jobs.push({
    documentId,
    fileId,
    fileName,
    title: String(row.title || fileName),
    mimeType: "",
    ext,
    moduleId: row.module_id ? String(row.module_id) : null,
  });

  void drainDriveQueue();
  return { success: true };
}
