import fs from "fs";
import path from "path";
import { NextResponse } from "next/server";
import { getDb, initDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Next.js writes a new BUILD_ID on every build, so this shows whether a deploy really rebuilt. */
function buildInfo() {
  try {
    const file = path.join(process.cwd(), ".next", "BUILD_ID");
    return { buildId: fs.readFileSync(file, "utf8").trim(), builtAt: fs.statSync(file).mtime.toISOString() };
  } catch {
    return { buildId: "dev", builtAt: null };
  }
}

export async function GET() {
  const info = {
    ...buildInfo(),
    // Booleans only — never expose the values.
    config: { googleDriveApi: !!process.env.GOOGLE_API_KEY, groq: !!process.env.GROQ_API_KEY },
    // A small uptime means the server restarted recently (crash or out of memory).
    uptimeSeconds: Math.round(process.uptime()),
    memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
  };
  try {
    await initDb();
    await getDb().execute("SELECT 1");
    return NextResponse.json({ ok: true, ...info });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err.message, ...info }, { status: 500 });
  }
}
