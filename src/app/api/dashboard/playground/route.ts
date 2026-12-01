import { NextRequest, NextResponse } from "next/server";
import { processMentorshipQuestion } from "@/lib/assistant";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Lets the mentor test the bot from the dashboard without Discord. Uses the same pipeline. */
export async function POST(req: NextRequest) {
  const { question, conversationId } = await req.json();
  if (!String(question || "").trim()) return NextResponse.json({ error: "Question is required" }, { status: 400 });

  const result = await processMentorshipQuestion({
    userId: "dashboard-test",
    userName: "Test Student",
    channelId: process.env.DISCORD_QA_CHANNEL_ID || "playground",
    threadId: `playground:${conversationId || "default"}`,
    memberRoles: undefined,
    question: String(question),
    source: "playground",
  });
  return NextResponse.json(result);
}
