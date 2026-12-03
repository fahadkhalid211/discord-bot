import { NextRequest, NextResponse } from "next/server";
import { getDb, initDb, markKnowledgeRemoved } from "@/lib/db";
import { replaceChunks } from "@/lib/ingestion";
import { kickSummaries } from "@/lib/summaries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  await initDb();
  const db = getDb();
  const id = new URL(req.url).searchParams.get("id");

  if (id) {
    const doc = await db.execute({
      sql: "SELECT id, module_id, title, file_type, file_name, char_count, status, error, created_at FROM documents WHERE id = ?",
      args: [id],
    });
    if (!doc.rows.length) return NextResponse.json({ error: "Document not found" }, { status: 404 });
    const chunks = await db.execute({
      sql: "SELECT id, content, timestamp_info FROM chunks WHERE document_id = ? ORDER BY rowid ASC",
      args: [id],
    });
    return NextResponse.json({ document: doc.rows[0], chunks: chunks.rows });
  }

  const rows = await db.execute(`
    SELECT d.id, d.module_id, d.title, d.file_type, d.file_name, d.char_count, d.created_at,
           COALESCE(d.status, 'ready') AS status, d.error, d.progress, d.source_url,
           m.title AS module_title, m.module_number,
           (SELECT COUNT(*) FROM chunks c WHERE c.document_id = d.id) AS chunk_count
    FROM documents d
    LEFT JOIN modules m ON d.module_id = m.id
    ORDER BY d.created_at DESC
  `);
  return NextResponse.json(rows.rows);
}

/** Edit a document's title/module and its text sections. */
export async function PATCH(req: NextRequest) {
  await initDb();
  const db = getDb();
  const { id, title, module_id, chunks } = await req.json();
  if (!id || !Array.isArray(chunks)) {
    return NextResponse.json({ error: "Document id and chunks array are required" }, { status: 400 });
  }

  // Keep the AI search hints for sections whose text didn't change.
  const old = await db.execute({ sql: "SELECT content, keywords FROM chunks WHERE document_id = ?", args: [id] });
  const oldHints = new Map(old.rows.map((r) => [String(r.content), r.keywords ? String(r.keywords) : ""]));

  const entries = chunks
    .map((c: any) => ({
      content: String(c.content || "").trim(),
      timestampInfo: c.timestamp_info ? String(c.timestamp_info).trim() : null,
    }))
    .filter((c: any) => c.content.length > 0);

  if (title) await db.execute({ sql: "UPDATE documents SET title = ? WHERE id = ?", args: [String(title).trim(), id] });
  await replaceChunks(
    id,
    module_id ? String(module_id) : null,
    entries,
    entries.map((e: any) => oldHints.get(e.content) || "")
  );

  kickSummaries(); // content changed: write a fresh summary for overview questions
  return NextResponse.json({ success: true, chunkCount: entries.length });
}

export async function DELETE(req: NextRequest) {
  await initDb();
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing document id" }, { status: 400 });
  await getDb().batch(
    [
      { sql: "DELETE FROM chunks WHERE document_id = ?", args: [id] },
      { sql: "DELETE FROM documents WHERE id = ?", args: [id] },
    ],
    "write"
  );
  await markKnowledgeRemoved();
  return NextResponse.json({ success: true });
}
