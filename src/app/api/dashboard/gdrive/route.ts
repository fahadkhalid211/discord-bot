import { NextRequest, NextResponse } from "next/server";
import { initDb } from "@/lib/db";
import {
  cancelDriveQueue,
  enqueueDriveImports,
  getDriveQueueStatus,
  retryDriveDocument,
  scanGoogleDriveUrl,
} from "@/lib/gdrive";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  return NextResponse.json(getDriveQueueStatus());
}

export async function POST(req: NextRequest) {
  try {
    await initDb();
    const body = await req.json();
    const action = String(body?.action || "");

    if (action === "scan") {
      const url = String(body?.url || "").trim();
      if (!url) return NextResponse.json({ error: "Google Drive URL is required" }, { status: 400 });
      const scan = await scanGoogleDriveUrl(url);
      return NextResponse.json(scan);
    }

    if (action === "import") {
      const items = Array.isArray(body?.items) ? body.items : [];
      if (!items.length) return NextResponse.json({ error: "Select at least one file to import" }, { status: 400 });
      const res = await enqueueDriveImports({
        items,
        moduleId: body?.moduleId || null,
        autoCreateModules: body?.autoCreateModules !== false,
      });
      return NextResponse.json({ success: true, ...res });
    }

    if (action === "retry") {
      const documentId = String(body?.documentId || "");
      if (!documentId) return NextResponse.json({ error: "documentId is required" }, { status: 400 });
      const res = await retryDriveDocument(documentId);
      return NextResponse.json(res);
    }

    if (action === "cancel") {
      const res = await cancelDriveQueue();
      return NextResponse.json({ success: true, ...res });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err: any) {
    console.error("[gdrive api]", err);
    return NextResponse.json({ error: err?.message || "Google Drive request failed" }, { status: 500 });
  }
}
