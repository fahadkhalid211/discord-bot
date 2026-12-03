import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { ALL_EXT } from "./ingestion";

/**
 * Resumable chunked uploads. The browser sends a large file in fixed-size pieces; each piece
 * is written straight to its offset in a temp file. Nothing is held in memory beyond one chunk,
 * and a failed piece can simply be sent again.
 */

export const CHUNK_SIZE = 8 * 1024 * 1024; // keep in sync with the dashboard uploader

export interface UploadSession {
  id: string;
  fileName: string;
  ext: string;
  size: number;
  moduleId: string | null;
  title: string;
  createdAt: number;
}

export function uploadDir() {
  const dir = process.env.UPLOAD_TMP_DIR || path.join(os.tmpdir(), "mentor-uploads");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Finished uploads waiting for processing. Kept apart so stale-upload cleanup never touches them. */
export function readyDir() {
  const dir = path.join(uploadDir(), "ready");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const ID_RE = /^[0-9a-f-]{36}$/;
const metaPath = (id: string) => path.join(uploadDir(), `${id}.json`);
export const dataPath = (s: Pick<UploadSession, "id" | "ext">) => path.join(uploadDir(), `${s.id}.${s.ext}`);

export function maxUploadBytes() {
  return Number(process.env.MAX_UPLOAD_MB || 4096) * 1024 * 1024;
}

/** Remove abandoned uploads (browser closed mid-upload) older than a day. Finished files in ready/ are left alone. */
export function cleanupStaleUploads(maxAgeMs = 24 * 3600 * 1000) {
  const dir = uploadDir();
  const now = Date.now();
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    try {
      const st = fs.statSync(p);
      if (st.isFile() && now - st.mtimeMs > maxAgeMs) fs.rmSync(p, { force: true });
    } catch {}
  }
}

export function createUploadSession(input: { fileName: string; size: number; moduleId: string | null; title?: string }): UploadSession {
  const fileName = path.basename(String(input.fileName || "")).slice(0, 255);
  const ext = (fileName.split(".").pop() || "").toLowerCase();
  if (!fileName || !ALL_EXT.includes(ext)) {
    throw new Error(`Unsupported file type .${ext}. Supported: ${ALL_EXT.join(", ")}`);
  }
  const size = Number(input.size);
  if (!Number.isFinite(size) || size <= 0) throw new Error("File is empty.");
  if (size > maxUploadBytes()) {
    throw new Error(`File is ${Math.round(size / 1048576)}MB; the limit is ${Math.round(maxUploadBytes() / 1048576)}MB (MAX_UPLOAD_MB).`);
  }
  const free = freeDiskBytes(uploadDir());
  if (free !== null && free < size + 512 * 1024 * 1024) {
    throw new Error(`Not enough disk space on the server for this file (${Math.round(free / 1048576)}MB free).`);
  }

  cleanupStaleUploads();
  const session: UploadSession = {
    id: crypto.randomUUID(),
    fileName,
    ext,
    size,
    moduleId: input.moduleId || null,
    title: (input.title || "").trim() || fileName.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim(),
    createdAt: Date.now(),
  };
  fs.writeFileSync(metaPath(session.id), JSON.stringify(session));
  fs.writeFileSync(dataPath(session), ""); // create empty target file
  return session;
}

export function getUploadSession(id: string): UploadSession {
  if (!ID_RE.test(id)) throw new Error("Invalid upload id");
  const p = metaPath(id);
  if (!fs.existsSync(p)) throw new Error("Upload not found or expired. Please upload the file again.");
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

export async function writeChunk(session: UploadSession, index: number, data: Buffer) {
  const offset = index * CHUNK_SIZE;
  if (!Number.isInteger(index) || index < 0 || offset >= session.size) throw new Error("Chunk index out of range");
  const expected = Math.min(CHUNK_SIZE, session.size - offset);
  if (data.length !== expected) throw new Error(`Chunk ${index} has ${data.length} bytes, expected ${expected}`);
  const fh = await fs.promises.open(dataPath(session), "r+");
  try {
    await fh.write(data, 0, data.length, offset);
  } finally {
    await fh.close();
  }
}

/**
 * Verify the assembled file and move it to ready/, where it waits for processing (and survives
 * a server restart when UPLOAD_TMP_DIR is on a persistent volume). Returns its new path.
 */
export function finishUploadSession(session: UploadSession): string {
  const file = dataPath(session);
  const actual = fs.statSync(file).size;
  if (actual !== session.size) throw new Error(`Upload incomplete: received ${actual} of ${session.size} bytes.`);
  const ready = path.join(readyDir(), path.basename(file));
  fs.renameSync(file, ready);
  fs.rmSync(metaPath(session.id), { force: true });
  return ready;
}

export function abortUploadSession(id: string) {
  if (!ID_RE.test(id)) return;
  for (const f of fs.readdirSync(uploadDir())) if (f.startsWith(id)) fs.rmSync(path.join(uploadDir(), f), { force: true });
}

function freeDiskBytes(dir: string): number | null {
  try {
    const s = (fs as any).statfsSync?.(dir);
    return s ? Number(s.bavail) * Number(s.bsize) : null;
  } catch {
    return null;
  }
}
