import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { toFile } from "groq-sdk";
import { getGroqClient } from "./groq";

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface TranscriptionResult {
  fullText: string;
  segments: TranscriptSegment[];
}

export function formatSeconds(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const mm = m.toString().padStart(2, "0");
  const ss = s.toString().padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** ffmpeg from FFMPEG_PATH, the bundled ffmpeg-static binary, or the system PATH. */
export function findFfmpeg(): string | null {
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) return process.env.FFMPEG_PATH;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const p = require("ffmpeg-static");
    if (p && fs.existsSync(p)) return p;
  } catch {}
  return "ffmpeg"; // last resort: rely on PATH (spawn will fail cleanly if missing)
}

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { windowsHide: true });
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr = (stderr + d.toString()).slice(-4000)));
    proc.on("error", reject);
    proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-500)}`))));
  });
}

const GROQ_AUDIO_LIMIT = 24 * 1024 * 1024;
const SEGMENT_SECONDS = 20 * 60; // 20 min of 32kbps mono ≈ 4.8MB — far below Groq's 25MB limit

/**
 * Transcribe any audio/video file. Uses ffmpeg to strip video, compress to mono speech
 * quality and split into segments, so hour-long lessons work. Falls back to sending the
 * raw file when ffmpeg isn't available and the file is small enough.
 */
export async function transcribeMediaFile(
  filePathOrUrl: string,
  fileName: string,
  onProgress?: (msg: string) => void
): Promise<TranscriptionResult> {
  const ffmpeg = findFfmpeg();
  const isUrl = /^https?:\/\//i.test(filePathOrUrl);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "mentor-media-"));

  try {
    let parts: string[] = [];
    try {
      onProgress?.("Extracting audio…");
      const inputArgs = isUrl
        ? ["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5", "-i", filePathOrUrl]
        : ["-i", filePathOrUrl];

      await run(ffmpeg!, [
        "-hide_banner", "-loglevel", "error", "-y",
        ...inputArgs,
        "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k",
        "-f", "segment", "-segment_time", String(SEGMENT_SECONDS), "-reset_timestamps", "1",
        path.join(workDir, "part_%03d.mp3"),
      ]);
      parts = fs.readdirSync(workDir).filter((f) => f.endsWith(".mp3")).sort().map((f) => path.join(workDir, f));
    } catch (err) {
      if (isUrl) {
        throw new Error(`Streaming audio extraction failed: ${(err as Error).message.slice(0, 200)}`);
      }
      const msg = (err as Error).message;
      // ffmpeg ran but couldn't read the media: the file itself is the problem, not the install.
      if (/moov atom not found|Invalid data found|could not find codec|does not contain any stream|Output file .* does not contain|End of file/i.test(msg)) {
        throw new Error(
          "This file isn't a readable video/audio file — it may be corrupted or only partly uploaded/exported. Re-export it (MP4 or MP3) and upload again."
        );
      }
      const size = fs.statSync(filePathOrUrl).size;
      if (size > GROQ_AUDIO_LIMIT) {
        throw new Error(
          `Could not process audio with ffmpeg (${(err as Error).message.slice(0, 200)}). Files over 24MB need ffmpeg — install it or set FFMPEG_PATH.`
        );
      }
      console.warn("[transcribe] ffmpeg unavailable, sending original file:", (err as Error).message);
      parts = [filePathOrUrl];
    }

    const groq = getGroqClient();
    const model = process.env.GROQ_WHISPER_MODEL || "whisper-large-v3-turbo";
    const segments: TranscriptSegment[] = [];
    const texts: string[] = [];

    for (let i = 0; i < parts.length; i++) {
      onProgress?.(`Transcribing part ${i + 1} of ${parts.length}…`);
      const offset = parts.length > 1 ? i * SEGMENT_SECONDS : 0;
      const name = parts[i] === filePathOrUrl ? fileName : `part_${i}.mp3`;
      const file = await toFile(fs.readFileSync(parts[i]), name);

      let result: any;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          result = await groq.audio.transcriptions.create({
            file,
            model,
            response_format: "verbose_json",
            timestamp_granularities: ["segment"],
          } as any);
          break;
        } catch (err: any) {
          if (err?.status === 429 && attempt < 2) {
            const wait = Math.min(Number(err?.headers?.["retry-after"]) || 20, 90);
            onProgress?.(`Rate limited by Groq, waiting ${wait}s…`);
            await new Promise((r) => setTimeout(r, wait * 1000));
            continue;
          }
          throw err;
        }
      }

      texts.push(result.text || "");
      for (const s of result.segments || []) {
        segments.push({ start: s.start + offset, end: s.end + offset, text: String(s.text || "").trim() });
      }
      if (!(result.segments || []).length && result.text) {
        segments.push({ start: offset, end: offset, text: String(result.text).trim() });
      }
    }

    return { fullText: texts.join(" ").trim(), segments };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
