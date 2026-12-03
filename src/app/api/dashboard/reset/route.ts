import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { getDb, initDb, markKnowledgeRemoved } from "@/lib/db";
import { cancelDriveQueue } from "@/lib/gdrive";

export const dynamic = "force-dynamic";

type Scope = "knowledge" | "conversations" | "all";

/** Copy the SQLite file aside before wiping, so a mistaken reset can be undone by hand. */
function backupDatabase(): string | null {
  const url = process.env.DATABASE_URL || "file:./mentor.db";
  if (!url.startsWith("file:")) return null;
  const file = path.resolve(url.slice("file:".length));
  if (!fs.existsSync(file)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);
  const target = path.join(path.dirname(file), `mentor.backup-before-reset-${stamp}.db`);
  fs.copyFileSync(file, target);
  return path.basename(target);
}

export async function POST(req: NextRequest) {
  await initDb();
  const { scope, confirm } = await req.json().catch(() => ({}));
  if (!["knowledge", "conversations", "all"].includes(scope)) {
    return NextResponse.json({ error: "scope must be knowledge, conversations or all" }, { status: 400 });
  }
  if (confirm !== "DELETE") return NextResponse.json({ error: 'Type DELETE to confirm' }, { status: 400 });

  const s = scope as Scope;
  const db = getDb();
  // Make sure the WAL is flushed into the main file before copying it.
  await db.execute("PRAGMA wal_checkpoint(TRUNCATE)").catch(() => {});
  const backup = backupDatabase();

  const statements: string[] = [];
  if (s === "knowledge" || s === "all") {
    await cancelDriveQueue().catch(() => {});
    statements.push("DELETE FROM chunks", "DELETE FROM documents", "DELETE FROM modules");
  }
  if (s === "conversations" || s === "all") {
    statements.push("DELETE FROM mentor_reviews", "DELETE FROM questions");
  }
  await db.batch(statements, "write");
  if (s !== "conversations") await markKnowledgeRemoved();
  await db.execute("VACUUM").catch(() => {});

  return NextResponse.json({ success: true, scope: s, backup });
}
