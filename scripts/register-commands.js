require("dotenv").config();

const token = process.env.DISCORD_BOT_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !clientId) {
  console.error("Error: DISCORD_BOT_TOKEN and DISCORD_CLIENT_ID are required in .env");
  process.exit(1);
}

const commands = [
  {
    name: "ask",
    description: "Ask a question to the AI Mentor",
    options: [
      {
        name: "question",
        description: "Your question regarding the course or mentorship",
        type: 3, // STRING
        required: true,
      },
    ],
  },
];

async function registerCommands() {
  const url = guildId
    ? `https://discord.com/api/v10/applications/${clientId}/guilds/${guildId}/commands`
    : `https://discord.com/api/v10/applications/${clientId}/commands`;

  console.log(`Registering commands to: ${url}`);

  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bot ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
  });

  if (res.ok) {
    const data = await res.json();
    console.log("Successfully registered commands:", data);
  } else {
    const err = await res.text();
    console.error("Failed to register commands:", res.status, err);
  }
}

registerCommands();
