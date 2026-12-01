import { NextRequest, NextResponse } from "next/server";
import { initDb } from "@/lib/db";
import { ingestText } from "@/lib/ingestion";

export const dynamic = "force-dynamic";

/** Add a written note / FAQ / pasted lesson text directly to the knowledge base. */
export async function POST(req: NextRequest) {
  await initDb();
  const { title, text, moduleId } = await req.json();
  if (!String(title || "").trim() || !String(text || "").trim()) {
    return NextResponse.json({ error: "Title and text are required" }, { status: 400 });
  }
  const result = await ingestText({ title: String(title).trim(), text: String(text), moduleId: moduleId || null });
  return NextResponse.json({ success: true, ...result });
}
