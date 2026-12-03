import { NextRequest, NextResponse } from "next/server";
import { getDb, initDb } from "@/lib/db";
import { createDocument, fileTypeFor } from "@/lib/ingestion";
import { enqueueUploadProcessing } from "@/lib/recovery";
import {
  CHUNK_SIZE,
  abortUploadSession,
  createUploadSession,
  finishUploadSession,
  getUploadSession,
  writeChunk,
} from "@/lib/uploads";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Chunked upload protocol (JSON body with `action`):
 *   init     { fileName, size, moduleId?, title? } -> { uploadId, chunkSize }
 *   complete { uploadId }                          -> { documentId } and processing is queued
 *   abort    { uploadId }
 * Chunks: PUT ?uploadId=…&index=N with the raw bytes as the body.
 */
export async function POST(req: NextRequest) {
  try {
    await initDb();
    const body = await req.json();
    const action = String(body?.action || "");

    if (action === "init") {
      const s = createUploadSession({ fileName: body.fileName, size: body.size, moduleId: body.moduleId || null, title: body.title });
      return NextResponse.json({ uploadId: s.id, chunkSize: CHUNK_SIZE });
    }

    if (action === "complete") {
      const s = getUploadSession(String(body.uploadId || ""));
      const filePath = finishUploadSession(s);
      const documentId = await createDocument({ moduleId: s.moduleId, title: s.title, fileName: s.fileName, fileType: fileTypeFor(s.ext) });
      // Remember where the file is, so processing can resume after a server restart.
      await getDb().execute({ sql: "UPDATE documents SET upload_path = ? WHERE id = ?", args: [filePath, documentId] });
      enqueueUploadProcessing(documentId, filePath, s.fileName, s.moduleId, s.title);
      return NextResponse.json({ success: true, documentId, title: s.title });
    }

    if (action === "abort") {
      abortUploadSession(String(body.uploadId || ""));
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    console.error("Upload error:", err);
    return NextResponse.json({ error: err.message || "Upload failed" }, { status: 400 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const params = new URL(req.url).searchParams;
    const s = getUploadSession(String(params.get("uploadId") || ""));
    const index = Number(params.get("index"));
    const data = Buffer.from(await req.arrayBuffer());
    await writeChunk(s, index, data);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Chunk upload failed" }, { status: 400 });
  }
}
