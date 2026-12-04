import "dotenv/config";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  ChannelType,
  Message,
  MessageFlags,
  PermissionFlagsBits,
  ThreadAutoArchiveDuration,
  type GuildMember,
  type TextBasedChannel,
} from "discord.js";
import { processMentorshipQuestion, attachBotMessage, recordFeedback } from "../src/lib/assistant";
import { hasAllowedRole, splitDiscordMessage } from "../src/lib/discord";
import { getDb, initDb } from "../src/lib/db";
import { chatCompletion, MODELS } from "../src/lib/groq";

const token = process.env.DISCORD_BOT_TOKEN;
const qaChannelId = process.env.DISCORD_QA_CHANNEL_ID;
const menteeRoleIds = process.env.DISCORD_MENTEE_ROLE_ID;
// "Helpful / Not helpful" buttons under each answer (set FEEDBACK_BUTTONS=false to hide them).
const feedbackButtons = (process.env.FEEDBACK_BUTTONS ?? process.env.FEEDBACK_REACTIONS) !== "false";
const UP = "👍";
const DOWN = "👎";

/** Buttons have no public counter, unlike reactions, and only the asker's click counts. */
function feedbackRow(questionId: string, chosen?: 1 | -1) {
  const up = new ButtonBuilder()
    .setCustomId(`fb:up:${questionId}`)
    .setEmoji(UP)
    .setLabel(chosen === 1 ? "Marked helpful" : "Helpful")
    .setStyle(chosen === 1 ? ButtonStyle.Success : ButtonStyle.Secondary)
    .setDisabled(chosen !== undefined);
  const down = new ButtonBuilder()
    .setCustomId(`fb:down:${questionId}`)
    .setEmoji(DOWN)
    .setLabel(chosen === -1 ? "Marked not helpful" : "Not helpful")
    .setStyle(chosen === -1 ? ButtonStyle.Danger : ButtonStyle.Secondary)
    .setDisabled(chosen !== undefined);
  return new ActionRowBuilder<ButtonBuilder>().addComponents(up, down);
}

if (!token) {
  console.error("DISCORD_BOT_TOKEN is not defined in .env");
  process.exit(1);
}
if (!qaChannelId) console.warn("⚠️  DISCORD_QA_CHANNEL_ID is not set — the bot will answer in EVERY channel it can see.");
if (!menteeRoleIds) console.warn("⚠️  DISCORD_MENTEE_ROLE_ID is not set — anyone in the server can ask questions.");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, // must also be enabled in the Developer Portal → Bot → Privileged Gateway Intents
    GatewayIntentBits.GuildMessageReactions,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});

function isStaff(member: GuildMember | null | undefined, guildOwnerId?: string) {
  if (!member) return false;
  return member.id === guildOwnerId || member.permissions.has(PermissionFlagsBits.Administrator);
}

/** Who asked the first question in this thread (from our DB, else the thread's starter message). */
async function getThreadAsker(threadId: string, fetchStarter: () => Promise<Message | null>): Promise<string | null> {
  const res = await getDb().execute({
    sql: "SELECT user_id FROM questions WHERE thread_id = ? ORDER BY created_at ASC LIMIT 1",
    args: [threadId],
  });
  if (res.rows.length) return String(res.rows[0].user_id);
  const starter = await fetchStarter().catch(() => null);
  return starter?.author.id || null;
}

/** Keep the "Bot is typing…" indicator alive during long generations. */
function keepTyping(channel: TextBasedChannel) {
  const send = () => ("sendTyping" in channel ? channel.sendTyping().catch(() => {}) : undefined);
  send();
  const t = setInterval(send, 8000);
  return () => clearInterval(t);
}

/** Students often post screenshots (their listing, pricing tool, a guest message). Describe them for the AI. */
async function describeImages(message: Message): Promise<string> {
  const images = Array.from(message.attachments.values())
    .filter((a) => a.contentType?.startsWith("image/") && a.size < 4 * 1024 * 1024)
    .slice(0, 2);
  if (!images.length) return "";
  const out: string[] = [];
  for (const img of images) {
    try {
      const { content } = await chatCompletion({
        models: MODELS.vision(),
        temperature: 0.1,
        maxTokens: 800,
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: "A student in an Airbnb hosting course attached this to their question. Transcribe relevant text/numbers and briefly describe what it shows (e.g. listing page, pricing calendar, guest message, review). Plain text.",
              },
              { type: "image_url", image_url: { url: img.url } },
            ],
          },
        ],
      });
      out.push(content.trim());
    } catch (err) {
      console.warn("Could not read attached image:", (err as Error).message);
    }
  }
  return out.length ? `\n\n[Student attached ${out.length > 1 ? "images" : "an image"}: ${out.join(" | ")}]` : "";
}

async function sendAnswer(channel: TextBasedChannel, text: string, questionId?: string, replyTo?: Message) {
  const parts = splitDiscordMessage(text);
  let last: Message | null = null;
  const sent: Array<{ c: string; m: string }> = [];
  for (let i = 0; i < parts.length; i++) {
    const isLast = i === parts.length - 1;
    const payload: any = { content: parts[i], allowedMentions: { parse: [] as never[], repliedUser: true } };
    if (isLast && questionId && feedbackButtons) payload.components = [feedbackRow(questionId)];
    last = i === 0 && replyTo ? await replyTo.reply(payload) : await (channel as any).send(payload);
    if (last) sent.push({ c: last.channelId, m: last.id });
  }
  if (last && questionId) await attachBotMessage(questionId, last.id, sent).catch(() => {});
}

async function onFeedbackButton(interaction: any) {
  const [, dir, questionId] = String(interaction.customId).split(":");
  const value: 1 | -1 = dir === "up" ? 1 : -1;
  const res = await recordFeedback({ questionId }, interaction.user.id, value);

  if (res.status === "not_asker") {
    await interaction.reply({ content: "Only the person who asked this question can rate the answer.", flags: MessageFlags.Ephemeral });
    return;
  }
  if (res.status === "not_found") {
    await interaction.reply({ content: "I couldn't find this answer anymore.", flags: MessageFlags.Ephemeral });
    return;
  }

  // Show the choice on the message and lock the buttons.
  await interaction.update({ components: [feedbackRow(questionId, value)] });
  await interaction.followUp({
    content:
      value === 1
        ? "Thanks — glad that helped!"
        : "Thanks for letting me know — I'll take a closer look at this one personally and follow up here.",
    flags: MessageFlags.Ephemeral,
  });
}

client.once(Events.ClientReady, async (c) => {
  await initDb();
  console.log(`🤖 Logged in as ${c.user.tag}`);
  console.log(`   Q&A channel: ${qaChannelId || "ALL CHANNELS"} | Member role(s): ${menteeRoleIds || "anyone"}`);
  if (qaChannelId) {
    const ch = await c.channels.fetch(qaChannelId).catch(() => null);
    if (!ch) console.warn("⚠️  The bot can't see the Q&A channel. Check the channel ID and the bot's permissions.");
  }
});

// ---------------------------------------------------------------------------
// Plain messages in the Q&A channel (each new question gets its own thread)
// ---------------------------------------------------------------------------
client.on(Events.MessageCreate, async (message: Message) => {
  if (message.author.bot || !message.guild) return;

  const inThread = message.channel.isThread();
  const parentId = inThread ? (message.channel as any).parentId : message.channelId;
  if (qaChannelId && parentId !== qaChannelId) return;

  const botMentioned = client.user ? message.mentions.users.has(client.user.id) : false;
  const staff = isStaff(message.member, message.guild.ownerId);

  if (inThread) {
    // In a thread, only answer the student who asked — or anyone who @mentions the bot.
    // This lets you (the mentor) jump into a thread without the bot replying to you.
    const thread = message.channel as any;
    const asker = await getThreadAsker(message.channelId, () => thread.fetchStarterMessage());
    if (!botMentioned && asker && asker !== message.author.id) return;
    if (!botMentioned && !asker && staff) return;
  } else if (staff && message.content.startsWith("!")) {
    return; // staff announcements / commands in the channel are ignored
  }

  const memberRoles = message.member ? Array.from(message.member.roles.cache.keys()) : [];
  if (!staff && !hasAllowedRole(memberRoles, menteeRoleIds)) {
    await message
      .reply({ content: "🔒 This channel is for active mentorship members. If you've just joined, ask the team to activate your member role.", allowedMentions: { repliedUser: true } })
      .catch(() => {});
    return;
  }

  let question = message.cleanContent.replace(new RegExp(`@${client.user?.username}\\b`, "g"), "").trim();
  const imageNote = await describeImages(message);
  if (!question && !imageNote) return;
  question = (question || "Can you look at this?") + imageNote;

  console.log(`[Q] @${message.author.username}: ${question.slice(0, 100)}`);

  let channel: TextBasedChannel = message.channel as TextBasedChannel;
  let threadId = inThread ? message.channelId : undefined;

  if (!inThread && message.channel.type === ChannelType.GuildText) {
    try {
      const title = message.cleanContent.replace(/\s+/g, " ").trim().slice(0, 90) || "Question";
      const thread = await message.startThread({ name: title, autoArchiveDuration: ThreadAutoArchiveDuration.OneDay });
      channel = thread;
      threadId = thread.id;
    } catch (err) {
      console.warn("Could not create a thread (needs 'Create Public Threads' permission) — replying in channel:", (err as Error).message);
    }
  }

  const stopTyping = keepTyping(channel);
  try {
    const result = await processMentorshipQuestion({
      userId: message.author.id,
      userName: message.member?.displayName || message.author.globalName || message.author.username,
      guildId: message.guildId || undefined,
      channelId: parentId,
      threadId,
      memberRoles: staff ? undefined : memberRoles,
      question,
      source: "message",
    });
    stopTyping();
    await sendAnswer(channel, result.message, result.questionId, threadId ? undefined : message);
  } catch (err) {
    stopTyping();
    console.error("Error answering message:", err);
    await (channel as any).send("Sorry — something went wrong on my side. I've let the team know.").catch(() => {});
  }
});

// ---------------------------------------------------------------------------
// Legacy 👍 / 👎 reactions (answers sent before rating buttons existed).
// Only the asker's reaction counts. New answers use buttons instead.
// ---------------------------------------------------------------------------
client.on(Events.MessageReactionAdd, async (reaction, user) => {
  if (user.bot) return;
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.message.author?.id !== client.user?.id) return;
    const emoji = reaction.emoji.name;
    if (emoji !== UP && emoji !== DOWN) return;
    const res = await recordFeedback({ botMessageId: reaction.message.id }, user.id, emoji === UP ? 1 : -1);
    if (res.status === "recorded" && res.flaggedNow) {
      await reaction.message.reply({ content: "Thanks for letting me know — I'll take a closer look at this one personally.", allowedMentions: { parse: [] } }).catch(() => {});
    }
  } catch (err) {
    console.warn("Reaction handling failed:", (err as Error).message);
  }
});

// ---------------------------------------------------------------------------
// /ask slash command (works when no Interactions Endpoint URL is configured)
// ---------------------------------------------------------------------------
client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isButton() && interaction.customId.startsWith("fb:")) {
    await onFeedbackButton(interaction).catch((err) => console.warn("Feedback button failed:", (err as Error).message));
    return;
  }
  if (!interaction.isChatInputCommand() || interaction.commandName !== "ask") return;

  const question = interaction.options.getString("question", true);
  const channel = interaction.channel;
  const inThread = channel?.isThread() ?? false;
  const parentId = inThread ? (channel as any).parentId : interaction.channelId;

  if (qaChannelId && parentId !== qaChannelId) {
    await interaction.reply({ content: `Questions are answered in <#${qaChannelId}> — ask there and I'll jump in!`, flags: MessageFlags.Ephemeral });
    return;
  }

  const member = interaction.member as GuildMember | null;
  const staff = isStaff(member, interaction.guild?.ownerId);
  const memberRoles = member?.roles && "cache" in member.roles ? Array.from(member.roles.cache.keys()) : ((interaction.member?.roles as string[]) || []);
  if (!staff && !hasAllowedRole(memberRoles, menteeRoleIds)) {
    await interaction.reply({ content: "🔒 This is for active mentorship members only.", flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.deferReply();
  try {
    const result = await processMentorshipQuestion({
      userId: interaction.user.id,
      userName: member?.displayName || interaction.user.globalName || interaction.user.username,
      guildId: interaction.guildId || undefined,
      channelId: parentId,
      threadId: inThread ? interaction.channelId : undefined,
      memberRoles: staff ? undefined : memberRoles,
      question,
      source: "slash",
    });

    const parts = splitDiscordMessage(`> ${question.slice(0, 300)}\n\n${result.message}`);
    const buttons = result.questionId && feedbackButtons ? [feedbackRow(result.questionId)] : [];
    const reply = await interaction.editReply({
      content: parts[0],
      allowedMentions: { parse: [] },
      components: parts.length === 1 ? buttons : [],
    });
    const sent = [{ c: reply.channelId, m: reply.id }];
    for (let i = 1; i < parts.length; i++) {
      const f = await interaction.followUp({ content: parts[i], allowedMentions: { parse: [] }, components: i === parts.length - 1 ? buttons : [] });
      sent.push({ c: f.channelId, m: f.id });
    }

    if (result.questionId) {
      await attachBotMessage(result.questionId, reply.id, sent).catch(() => {});
      // Open a thread on the answer so the student can ask follow-ups naturally.
      if (!inThread && channel?.type === ChannelType.GuildText) {
        const thread = await reply.startThread({ name: question.slice(0, 90), autoArchiveDuration: ThreadAutoArchiveDuration.OneDay }).catch(() => null);
        if (thread) {
          await getDb().execute({ sql: "UPDATE questions SET thread_id = ? WHERE id = ?", args: [thread.id, result.questionId] });
        }
      }
    }
  } catch (err) {
    console.error("Error answering /ask:", err);
    await interaction.editReply("Sorry — something went wrong on my side. I've let the team know.").catch(() => {});
  }
});

process.on("unhandledRejection", (err) => console.error("Unhandled rejection:", err));
client.login(token);
