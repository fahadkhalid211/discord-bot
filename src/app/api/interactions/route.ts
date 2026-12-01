import { NextRequest, NextResponse } from "next/server";
import {
  verifyDiscordSignature,
  editOriginalInteractionResponse,
  followupInteractionMessage,
  hasAllowedRole,
  splitDiscordMessage,
} from "@/lib/discord";
import { processMentorshipQuestion } from "@/lib/assistant";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Discord HTTP interactions endpoint (optional). Only needed if you set an
 * "Interactions Endpoint URL" in the Developer Portal. When running the gateway
 * bot (recommended for local + Hostinger VPS) leave that URL empty and the
 * gateway handles /ask itself.
 */
export async function POST(req: NextRequest) {
  const publicKey = process.env.DISCORD_PUBLIC_KEY;
  if (!publicKey) return new NextResponse("DISCORD_PUBLIC_KEY is not configured", { status: 500 });

  const rawBody = await req.text();
  const valid = verifyDiscordSignature(
    rawBody,
    req.headers.get("x-signature-ed25519") || "",
    req.headers.get("x-signature-timestamp") || "",
    publicKey
  );
  if (!valid) return new NextResponse("Invalid request signature", { status: 401 });

  const interaction = JSON.parse(rawBody);
  if (interaction.type === 1) return NextResponse.json({ type: 1 }); // PING

  if (interaction.type === 2 && interaction.data?.name === "ask") {
    const question = String(interaction.data.options?.find((o: any) => o.name === "question")?.value || "");
    const member = interaction.member;
    const user = member?.user || interaction.user;
    const roles: string[] = member?.roles || [];
    const isAdmin = (BigInt(member?.permissions || "0") & BigInt(0x8)) !== BigInt(0);
    const channel = interaction.channel || {};
    const inThread = [10, 11, 12].includes(channel.type);
    const parentId = inThread ? channel.parent_id : interaction.channel_id;
    const qaChannelId = process.env.DISCORD_QA_CHANNEL_ID;

    if (qaChannelId && parentId !== qaChannelId) {
      return NextResponse.json({ type: 4, data: { content: `Questions are answered in <#${qaChannelId}>.`, flags: 64 } });
    }
    if (!isAdmin && !hasAllowedRole(roles, process.env.DISCORD_MENTEE_ROLE_ID)) {
      return NextResponse.json({ type: 4, data: { content: "🔒 This is for active mentorship members only.", flags: 64 } });
    }

    const appId = interaction.application_id;
    const token = interaction.token;

    // Long-running Node servers (local / Hostinger) keep this promise alive after responding.
    void (async () => {
      try {
        const result = await processMentorshipQuestion({
          userId: user?.id || "unknown",
          userName: member?.nick || user?.global_name || user?.username || "Student",
          guildId: interaction.guild_id,
          channelId: parentId,
          threadId: inThread ? interaction.channel_id : undefined,
          memberRoles: isAdmin ? undefined : roles,
          question,
          source: "slash",
        });
        const parts = splitDiscordMessage(`> ${question.slice(0, 300)}\n\n${result.message}`);
        await editOriginalInteractionResponse(appId, token, { content: parts[0] });
        for (const p of parts.slice(1)) await followupInteractionMessage(appId, token, p);
      } catch (err) {
        console.error("Error processing /ask:", err);
        await editOriginalInteractionResponse(appId, token, { content: "Sorry — something went wrong on my side." });
      }
    })();

    return NextResponse.json({ type: 5 }); // deferred "thinking…"
  }

  return NextResponse.json({ error: "Unknown interaction type" }, { status: 400 });
}
