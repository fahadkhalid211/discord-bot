/**
 * Preflight check for the Discord setup: intents, channel access and permissions.
 *   npx tsx scripts/check-discord.ts
 */
import "dotenv/config";
import { Client, Events, GatewayIntentBits, PermissionFlagsBits, PermissionsBitField } from "discord.js";

const { DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, DISCORD_QA_CHANNEL_ID, DISCORD_REVIEW_CHANNEL_ID, DISCORD_MENTEE_ROLE_ID } = process.env;

const ok = (m: string) => console.log(`  ✅ ${m}`);
const bad = (m: string) => console.log(`  ❌ ${m}`);
const warn = (m: string) => console.log(`  ⚠️  ${m}`);

async function main() {
  console.log("\nApplication");
  const appRes = await fetch("https://discord.com/api/v10/applications/@me", { headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` } });
  if (!appRes.ok) return bad(`Token rejected by Discord (${appRes.status}). Check DISCORD_BOT_TOKEN.`);
  const app = await appRes.json();
  const flags = Number(app.flags || 0);
  const msgContent = (flags & (1 << 18)) || (flags & (1 << 19));
  ok(`Bot application: ${app.name}`);
  msgContent ? ok("Message Content Intent is enabled") : bad("Message Content Intent is OFF → Developer Portal → Bot → Privileged Gateway Intents → Message Content Intent");

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  await client.login(DISCORD_BOT_TOKEN);
  await new Promise((r) => client.once(Events.ClientReady, r));

  console.log("\nServer");
  const guild = await client.guilds.fetch(DISCORD_GUILD_ID!).catch(() => null);
  if (!guild) {
    bad(`Bot is not in server ${DISCORD_GUILD_ID}. Invite it first.`);
    return client.destroy();
  }
  ok(`In server: ${guild.name}`);
  const me = await guild.members.fetchMe();

  const role = DISCORD_MENTEE_ROLE_ID ? await guild.roles.fetch(DISCORD_MENTEE_ROLE_ID).catch(() => null) : null;
  role ? ok(`Member role: @${role.name}`) : bad(`Member role ${DISCORD_MENTEE_ROLE_ID} not found`);

  const check = async (label: string, id: string | undefined, needed: Array<[bigint, string]>) => {
    console.log(`\n${label}`);
    const ch: any = id ? await guild.channels.fetch(id).catch(() => null) : null;
    if (!ch) return bad(`Channel ${id} not found or not visible to the bot`);
    ok(`#${ch.name}`);
    const perms: PermissionsBitField = ch.permissionsFor(me);
    for (const [flag, name] of needed) (perms.has(flag) ? ok : bad)(name);
  };

  await check("Q&A channel", DISCORD_QA_CHANNEL_ID, [
    [PermissionFlagsBits.ViewChannel, "View Channel"],
    [PermissionFlagsBits.SendMessages, "Send Messages"],
    [PermissionFlagsBits.ReadMessageHistory, "Read Message History"],
    [PermissionFlagsBits.CreatePublicThreads, "Create Public Threads"],
    [PermissionFlagsBits.SendMessagesInThreads, "Send Messages in Threads"],
    [PermissionFlagsBits.AddReactions, "Add Reactions"],
  ]);
  await check("Review channel", DISCORD_REVIEW_CHANNEL_ID, [
    [PermissionFlagsBits.ViewChannel, "View Channel"],
    [PermissionFlagsBits.SendMessages, "Send Messages"],
    [PermissionFlagsBits.EmbedLinks, "Embed Links"],
  ]);

  if (DISCORD_REVIEW_CHANNEL_ID === DISCORD_QA_CHANNEL_ID) warn("Review channel is the same as the Q&A channel — students would see review alerts.");

  const cmds = await guild.commands.fetch().catch(() => null);
  console.log("\nSlash commands");
  cmds?.some((c) => c.name === "ask") ? ok("/ask is registered") : warn("/ask not registered yet → npm run bot:register");

  client.destroy();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
