import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { initDb } from "@/lib/db";
import { ALL_EXT, createDocument, fileTypeFor, processUploadedFile } from "@/lib/ingestion";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  try {
    await initDb();
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const moduleId = (formData.get("moduleId") as string | null) || null;
    const titleInput = (formData.get("title") as string | null)?.trim();

    if (!file) return NextResponse.json({ error: "No file provided" }, { status: 400 });

    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ALL_EXT.includes(ext)) {
      return NextResponse.json({ error: `Unsupported file type .${ext}. Supported: ${ALL_EXT.join(", ")}` }, { status: 400 });
    }

    const maxMb = Number(process.env.MAX_UPLOAD_MB || 500);
    if (file.size > maxMb * 1024 * 1024) {
      return NextResponse.json({ error: `File is ${Math.round(file.size / 1048576)}MB; the limit is ${maxMb}MB (MAX_UPLOAD_MB).` }, { status: 400 });
    }

    const tempPath = path.join(os.tmpdir(), `mentor-upload-${crypto.randomUUID()}.${ext}`);
    fs.writeFileSync(tempPath, Buffer.from(await file.arrayBuffer()));

    const title = titleInput || file.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim();
    const documentId = await createDocument({ moduleId, title, fileName: file.name, fileType: fileTypeFor(ext) });

    // Runs in the background on a long-lived Node server (local / Hostinger VPS).
    void processUploadedFile(documentId, tempPath, file.name, moduleId, title);

    return NextResponse.json({ success: true, documentId, title });
  } catch (err: any) {
    console.error("Upload error:", err);
    return NextResponse.json({ error: err.message || "Failed to process file" }, { status: 500 });
  }
}
