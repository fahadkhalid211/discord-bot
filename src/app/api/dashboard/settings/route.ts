import { NextRequest, NextResponse } from "next/server";
import { initDb, getSetting, setSetting, DEFAULT_MENTOR_PROMPT } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  await initDb();
  return NextResponse.json({
    mentor_prompt: await getSetting("mentor_prompt", DEFAULT_MENTOR_PROMPT),
    confidence_threshold: await getSetting("confidence_threshold", "0.70"),
    writing_samples: await getSetting("writing_samples", ""),
    default_prompt: DEFAULT_MENTOR_PROMPT,
    config: {
      groq: !!process.env.GROQ_API_KEY,
      botToken: !!process.env.DISCORD_BOT_TOKEN,
      qaChannel: !!process.env.DISCORD_QA_CHANNEL_ID,
      reviewChannel: !!process.env.DISCORD_REVIEW_CHANNEL_ID,
      menteeRole: !!process.env.DISCORD_MENTEE_ROLE_ID,
    },
  });
}

export async function POST(req: NextRequest) {
  await initDb();
  const { mentor_prompt, confidence_threshold, writing_samples } = await req.json();
  if (typeof mentor_prompt === "string") await setSetting("mentor_prompt", mentor_prompt);
  if (typeof writing_samples === "string") await setSetting("writing_samples", writing_samples.slice(0, 8000));
  if (confidence_threshold !== undefined) {
    const t = Math.max(0, Math.min(1, parseFloat(String(confidence_threshold))));
    if (!isNaN(t)) await setSetting("confidence_threshold", t.toFixed(2));
  }
  return NextResponse.json({ success: true });
}
