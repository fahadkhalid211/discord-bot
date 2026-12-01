import { NextRequest, NextResponse } from "next/server";
import { getDb, initDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  await initDb();
  const db = getDb();
  const days = Math.max(1, Math.min(365, Number(new URL(req.url).searchParams.get("days") || 30)));
  const since = `-${days} days`;
  // Dashboard playground tests are excluded from analytics.
  const real = "COALESCE(q.source, 'message') != 'playground' AND q.created_at >= datetime('now', ?)";
  const course = "COALESCE(q.intent, 'course_question') = 'course_question'";

  const [totals, pending, daily, topics, topAskers, recent, refs, kb, common] = await Promise.all([
    db.execute({
      sql: `SELECT COUNT(*) AS total, SUM(q.is_flagged) AS flagged, COUNT(DISTINCT q.user_id) AS mentees,
                   AVG(q.confidence_score) AS avg_conf,
                   SUM(CASE WHEN q.feedback = 1 THEN 1 ELSE 0 END) AS thumbs_up,
                   SUM(CASE WHEN q.feedback = -1 THEN 1 ELSE 0 END) AS thumbs_down
            FROM questions q WHERE ${real}`,
      args: [since],
    }),
    db.execute(`SELECT COUNT(*) AS n FROM questions q LEFT JOIN mentor_reviews r ON r.question_id = q.id
                WHERE q.is_flagged = 1 AND COALESCE(r.status, 'pending') = 'pending'`),
    db.execute({
      sql: `SELECT date(q.created_at) AS day, COUNT(*) AS questions, SUM(q.is_flagged) AS flagged
            FROM questions q WHERE ${real} GROUP BY day ORDER BY day`,
      args: [since],
    }),
    db.execute({
      sql: `SELECT COALESCE(q.topic, 'General') AS topic, COUNT(*) AS count, SUM(q.is_flagged) AS flagged,
                   AVG(q.confidence_score) AS avg_conf
            FROM questions q WHERE ${real} AND ${course}
            GROUP BY topic ORDER BY count DESC LIMIT 12`,
      args: [since],
    }),
    db.execute({
      sql: `SELECT q.user_name, COUNT(*) AS count FROM questions q WHERE ${real}
            GROUP BY q.user_id ORDER BY count DESC LIMIT 8`,
      args: [since],
    }),
    db.execute({
      sql: `SELECT q.id, q.user_name, q.question, q.topic, q.confidence_score, q.is_flagged, q.feedback,
                   q.referenced_modules, q.created_at
            FROM questions q WHERE ${real} ORDER BY q.created_at DESC LIMIT 15`,
      args: [since],
    }),
    db.execute({
      sql: `SELECT q.referenced_modules FROM questions q WHERE ${real} AND q.referenced_modules IS NOT NULL`,
      args: [since],
    }),
    db.execute(
      `SELECT (SELECT COUNT(*) FROM documents) AS docs, (SELECT COUNT(*) FROM chunks) AS chunks,
              (SELECT COUNT(*) FROM modules) AS modules`
    ),
    db.execute({
      sql: `SELECT COALESCE(q.topic, 'General') AS topic, COALESCE(q.standalone_question, q.question) AS question
            FROM questions q WHERE ${real} AND ${course}
            ORDER BY q.created_at DESC LIMIT 400`,
      args: [since],
    }),
  ]);

  const moduleCounts: Record<string, number> = {};
  for (const row of refs.rows) {
    try {
      for (const m of JSON.parse(String(row.referenced_modules || "[]"))) moduleCounts[m] = (moduleCounts[m] || 0) + 1;
    } catch {}
  }

  // A few example questions per topic → "common questions".
  const examples: Record<string, string[]> = {};
  for (const r of common.rows) {
    const t = String(r.topic);
    examples[t] = examples[t] || [];
    const qText = String(r.question);
    if (examples[t].length < 3 && !examples[t].includes(qText)) examples[t].push(qText);
  }

  // Continuous daily series for the chart.
  const byDay = new Map(daily.rows.map((r) => [String(r.day), { questions: Number(r.questions), flagged: Number(r.flagged || 0) }]));
  const series: Array<{ day: string; questions: number; flagged: number }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    series.push({ day: d, ...(byDay.get(d) || { questions: 0, flagged: 0 }) });
  }

  const t: any = totals.rows[0] || {};
  const total = Number(t.total || 0);
  const flagged = Number(t.flagged || 0);

  return NextResponse.json({
    days,
    totalQuestions: total,
    flaggedCount: flagged,
    pendingReviews: Number(pending.rows[0]?.n || 0),
    activeMentees: Number(t.mentees || 0),
    avgConfidence: t.avg_conf === null || t.avg_conf === undefined ? null : Number(t.avg_conf),
    confidenceRate: total ? Math.round(((total - flagged) / total) * 100) : null,
    thumbsUp: Number(t.thumbs_up || 0),
    thumbsDown: Number(t.thumbs_down || 0),
    totalDocs: Number(kb.rows[0]?.docs || 0),
    totalChunks: Number(kb.rows[0]?.chunks || 0),
    totalModules: Number(kb.rows[0]?.modules || 0),
    daily: series,
    topics: topics.rows.map((r) => ({
      topic: String(r.topic),
      count: Number(r.count),
      flagged: Number(r.flagged || 0),
      avgConfidence: Number(r.avg_conf || 0),
      examples: examples[String(r.topic)] || [],
    })),
    topAskers: topAskers.rows.map((r) => ({ name: String(r.user_name), count: Number(r.count) })),
    topModules: Object.entries(moduleCounts)
      .map(([title, count]) => ({ title, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8),
    recentQuestions: recent.rows,
  });
}
