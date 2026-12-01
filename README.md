# Airbnb Mentor Bot — Discord AI assistant + dashboard

A Discord bot that answers your mentorship students in your own voice, using your course material (videos, PDFs, Word, PowerPoint, images, notes), plus a password-protected dashboard to manage the knowledge base, review flagged questions and see usage.

Runs on **Groq** (free tier works) and a local **SQLite** file. No vector DB and no paid services needed.

## What it does

| Requirement | How it works |
|---|---|
| Dedicated Q&A channel | Students post in `#ask-questions` (or use `/ask`). Each question gets its own thread. Messages anywhere else are ignored. |
| Members only | Only members with the role in `DISCORD_MENTEE_ROLE_ID` get answers. Admins and the server owner always can. |
| Understands the question, not just keywords | Every message is first rewritten into a standalone question, classified (course / small talk / admin / off-topic) and expanded into several search queries. When you upload content, AI also writes "questions this section answers" for each section. So *"how do I stop getting bad reviews"* finds a lesson called *"Guest Experience & 5-Star Ratings"*. |
| Follow-up questions | Conversation memory is stored per thread, so a follow-up like "and what about for a 1-bed?" keeps its context. In a thread the bot only replies to the student who asked, or to anyone who @mentions it, so you can join a thread without the bot talking over you. |
| Your tone and style | Set a persona under **Tone & Settings**, and paste real replies you've written under **Writing samples**. The answers you write in the Review Queue are reused automatically as style examples. |
| References course modules | Answers name the module and lesson they came from (e.g. *Module 3: Pricing & Revenue*), using only module names that exist in your knowledge base. |
| Flags what it can't answer | When confidence is below your threshold, the question goes to the **Review Queue** and an alert is posted in your private review channel. Your answer is posted back to the student's thread and can be saved as an FAQ, so the bot knows it next time. A student clicking **Not helpful** under an answer also sends it for review. |
| Dashboard | Shows questions per day, most common questions grouped by topic (with examples), modules referenced most, most active members, helpful / not helpful ratings, and recent questions. |
| Knowledge base you update yourself | Drag and drop files, import entire public Google Drive folders (including course videos), write notes or FAQs directly, edit any extracted text, and organise content by module. |

### Supported content

| Type | Formats | Notes |
|---|---|---|
| Video / audio | mp4, mov, mkv, webm, avi, m4v, mp3, wav, m4a, ogg, flac, aac | ffmpeg extracts and compresses the audio and splits it into 20-minute parts, so hour-long lessons work. Transcribed with Whisper, with timestamps. |
| Documents | pdf, docx, pptx | PDFs keep page numbers; PowerPoint includes speaker notes. Scanned PDFs: export the pages as images. |
| Images | png, jpg, webp, gif | Read with AI vision (text plus a description of screenshots and charts). |
| Text | txt, md, csv, html | Or use **Write note** in the dashboard. |

Students can also attach screenshots to their questions (their listing, a pricing calendar, a guest message). The bot reads them.

---

## Run it locally (Windows / Mac)

Requires Node.js 20 or newer.

```powershell
npm install
copy .env.example .env      # then fill it in (see below)
npm run bot:register        # once: registers the /ask command
```

Then use two terminals:

```powershell
npm run dev        # dashboard → http://localhost:3000
```
```powershell
npm run bot        # Discord bot (must stay running)
```

### Discord setup checklist
1. In the **Developer Portal**, open **Bot** and turn on **Message Content Intent** under Privileged Gateway Intents.
2. Invite the bot with these permissions: View Channels, Send Messages, Send Messages in Threads, Create Public Threads, Read Message History, Add Reactions, Embed Links, Attach Files, Use Slash Commands.
3. Turn on Developer Mode in Discord (User Settings → Advanced). Then right-click to copy the IDs for the server, the Q&A channel, the private review channel and the member role, and paste them into `.env`.
4. Leave **Interactions Endpoint URL** empty. The bot process handles `/ask` itself. Only set that URL if you deploy the webhook route in `src/app/api/interactions` on a public HTTPS server *and* aren't running the bot process.

### First steps in the dashboard
1. **Knowledge Base:** create your modules (number + title + short description), then upload content into each one.
2. **Tone & Settings:** write your persona and paste writing samples.
3. **Test Bot:** ask questions the way a student would, including follow-ups. Test questions are excluded from analytics.
4. Ask in Discord.

---

## Deploy to Hostinger

Use a **Hostinger VPS** (KVM 1 or above is plenty). The Discord bot holds a 24/7 connection to Discord and the database is a file on disk. Hostinger's shared and "Node.js web app" hosting can run the dashboard, but not a reliable always-on bot process.

```bash
# on the VPS (Ubuntu)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs ffmpeg
sudo npm i -g pm2
git clone <your repo> mentor-bot && cd mentor-bot     # or upload the folder (skip node_modules/.next)
npm ci && npm run build
nano .env           # copy your local .env; set DASHBOARD_URL=https://your-domain
scp mentor.db ...   # optional: bring your local knowledge base + history along
pm2 start ecosystem.config.js && pm2 save && pm2 startup
```

Put the dashboard behind HTTPS with a reverse proxy, for example Caddy (`your-domain { reverse_proxy localhost:3000 }`) or Nginx + Certbot. Back up `mentor.db` regularly, e.g. a daily cron `cp mentor.db backups/mentor-$(date +%F).db`.

Useful commands: `pm2 logs mentor-bot`, `pm2 restart all`. After pulling an update, run `npm ci && npm run build && pm2 restart all`.

### Deploy with Docker / Hostinger Docker Manager
A `Dockerfile`, `.dockerignore`, and `docker-compose.yml` are included (`dashboard` on port `3000` + `bot` sharing a persistent `mentor_data` volume at `/app/data/mentor.db` with `ffmpeg` installed):

```bash
cp .env.example .env   # fill in your keys + strong ADMIN_PASSWORD and SESSION_SECRET
docker compose up -d --build
```

To copy an existing local `mentor.db` into the Docker volume:
```bash
docker compose cp mentor.db dashboard:/app/data/mentor.db
docker compose restart dashboard bot
```

---

## Environment variables

See `.env.example`. You need `GROQ_API_KEY`, `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, the four Discord IDs and `ADMIN_PASSWORD`. Everything else is optional.

## Groq free tier notes
- If you hit a rate limit, it waits and retries, then falls back to another model. Long video uploads may pause on "Rate limited, waiting…" and then continue.
- Audio transcription on the free tier has an hourly limit on audio length. Upload a long course a few videos at a time.

## Project layout
```
scripts/bot-gateway.ts         Discord bot (messages, threads, /ask, rating buttons, screenshot reading)
scripts/register-commands.js   registers /ask
src/lib/assistant.ts           pipeline: access check → memory → understand → search → answer → flag
src/lib/groq.ts                LLM calls, model fallback, query understanding, answer prompt
src/lib/search.ts              BM25 + stemming + synonyms + multi-query fusion over chunks and AI hints
src/lib/ingestion.ts           file extraction, chunking, AI search hints, background processing
src/lib/transcription.ts       ffmpeg + Whisper
src/lib/auth.ts, middleware.ts dashboard login
src/app/                       dashboard UI + API routes
ecosystem.config.js            pm2 config for the VPS
```
