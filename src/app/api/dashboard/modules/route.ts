import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb, initDb, bumpKbVersion } from "@/lib/db";

export const dynamic = "force-dynamic";

function toNum(v: any): number | null {
  return v === undefined || v === null || v === "" || isNaN(Number(v)) ? null : Number(v);
}

export async function GET() {
  await initDb();
  const rows = await getDb().execute(`
    SELECT m.id, m.module_number, m.title, m.description, m.created_at,
           (SELECT COUNT(*) FROM documents d WHERE d.module_id = m.id) AS document_count,
           (SELECT COUNT(*) FROM chunks c WHERE c.module_id = m.id) AS chunk_count
    FROM modules m
    ORDER BY m.module_number IS NULL, m.module_number ASC, m.created_at ASC
  `);
  return NextResponse.json(rows.rows);
}

export async function POST(req: NextRequest) {
  await initDb();
  const { title, module_number, description } = await req.json();
  if (!String(title || "").trim()) return NextResponse.json({ error: "Title is required" }, { status: 400 });
  const id = "mod_" + crypto.randomUUID();
  await getDb().execute({
    sql: "INSERT INTO modules (id, module_number, title, description) VALUES (?, ?, ?, ?)",
    args: [id, toNum(module_number), String(title).trim(), description || null],
  });
  await bumpKbVersion();
  return NextResponse.json({ success: true, id });
}

export async function PATCH(req: NextRequest) {
  await initDb();
  const { id, title, module_number, description } = await req.json();
  if (!id || !String(title || "").trim()) return NextResponse.json({ error: "id and title are required" }, { status: 400 });
  await getDb().execute({
    sql: "UPDATE modules SET title = ?, module_number = ?, description = ? WHERE id = ?",
    args: [String(title).trim(), toNum(module_number), description || null, id],
  });
  await bumpKbVersion();
  return NextResponse.json({ success: true });
}

/** Deleting a module keeps its documents; they become "General". */
export async function DELETE(req: NextRequest) {
  await initDb();
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing module id" }, { status: 400 });
  await getDb().batch(
    [
      { sql: "UPDATE documents SET module_id = NULL WHERE module_id = ?", args: [id] },
      { sql: "UPDATE chunks SET module_id = NULL WHERE module_id = ?", args: [id] },
      { sql: "DELETE FROM modules WHERE id = ?", args: [id] },
    ],
    "write"
  );
  await bumpKbVersion();
  return NextResponse.json({ success: true });
}
