import nacl from "tweetnacl";

/** True if the member has at least one of the allowed roles (comma-separated IDs). No roles configured = open. */
export function hasAllowedRole(memberRoles: string[] | undefined, allowedRolesEnv: string | undefined): boolean {
  const allowed = (allowedRolesEnv || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (allowed.length === 0) return true;
  if (!memberRoles) return false;
  return allowed.some((roleId) => memberRoles.includes(roleId));
}

/** Split into Discord-safe messages, preferring paragraph, then line, then sentence boundaries. */
export function splitDiscordMessage(text: string, maxLength = 1900): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > maxLength) {
    const window = rest.slice(0, maxLength);
    let cut = window.lastIndexOf("\n\n");
    if (cut < maxLength * 0.5) cut = window.lastIndexOf("\n");
    if (cut < maxLength * 0.5) cut = window.lastIndexOf(". ") + 1;
    if (cut < maxLength * 0.3) cut = maxLength;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export function verifyDiscordSignature(rawBody: string, signature: string, timestamp: string, publicKey: string): boolean {
  if (!signature || !timestamp || !publicKey) return false;
  try {
    return nacl.sign.detached.verify(
      Buffer.from(timestamp + rawBody),
      Buffer.from(signature, "hex"),
      Buffer.from(publicKey, "hex")
    );
  } catch (err) {
    console.error("Signature verification error:", err);
    return false;
  }
}

export async function editOriginalInteractionResponse(applicationId: string, token: string, payload: { content: string }) {
  const res = await fetch(`https://discord.com/api/v10/webhooks/${applicationId}/${token}/messages/@original`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, allowed_mentions: { parse: [] } }),
  });
  if (!res.ok) console.error(`Failed to edit interaction response: ${res.status} ${await res.text()}`);
  return res;
}

export async function followupInteractionMessage(applicationId: string, token: string, content: string) {
  return fetch(`https://discord.com/api/v10/webhooks/${applicationId}/${token}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
  });
}

/** Post a plain message to any channel/thread via REST (used by the dashboard when a mentor answers). */
export async function postChannelMessage(channelId: string, content: string, mentionUserId?: string) {
  const botToken = process.env.DISCORD_BOT_TOKEN;
  if (!botToken || !channelId) return false;
  let ok = true;
  for (const part of splitDiscordMessage(content)) {
    const res = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bot ${botToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        content: part,
        allowed_mentions: mentionUserId ? { users: [mentionUserId] } : { parse: [] },
      }),
    });
    if (!res.ok) {
      ok = false;
      console.error(`postChannelMessage failed: ${res.status} ${await res.text()}`);
      break;
    }
  }
  return ok;
}

export async function sendMentorReviewAlert(params: {
  botToken: string;
  reviewChannelId: string;
  question: string;
  menteeName: string;
  reason?: string;
  confidenceScore: number;
  answerSummary: string;
  jumpUrl?: string;
  dashboardUrl?: string;
}) {
  const links = [
    params.jumpUrl ? `[Open conversation](${params.jumpUrl})` : null,
    params.dashboardUrl ? `[Answer in dashboard](${params.dashboardUrl})` : null,
  ].filter(Boolean);

  const embed = {
    title: "⚠️ Question needs your review",
    color: 0xffa500,
    fields: [
      { name: "Student", value: params.menteeName.slice(0, 256), inline: true },
      { name: "Confidence", value: `${Math.round(params.confidenceScore * 100)}%`, inline: true },
      { name: "Why flagged", value: (params.reason || "Confidence below threshold").slice(0, 1024) },
      { name: "Question", value: params.question.slice(0, 1024) },
      { name: "What the bot replied", value: params.answerSummary.slice(0, 1024) },
      ...(links.length ? [{ name: "Links", value: links.join(" • ") }] : []),
    ],
    footer: { text: "Answer it in the dashboard — the reply is posted back to the student and can be saved as an FAQ." },
    timestamp: new Date().toISOString(),
  };

  const res = await fetch(`https://discord.com/api/v10/channels/${params.reviewChannelId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bot ${params.botToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ embeds: [embed] }),
  });
  if (!res.ok) console.error(`Review alert failed: ${res.status} ${await res.text()}`);
}
