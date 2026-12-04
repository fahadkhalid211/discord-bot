"use client";

import { PlayCircle } from "lucide-react";
import { PageHeader } from "./ui";
import type { Tab } from "./Sidebar";

/** Written help for admins: how the bot works, day-to-day tasks and fixes for common problems. */

const SECTIONS: Array<{ id: string; title: string; body: React.ReactNode }> = [
  {
    id: "how",
    title: "How the bot works",
    body: (
      <>
        <ol>
          <li>A student posts a question in the Q&amp;A channel, or uses <code>/ask</code>.</li>
          <li>The bot opens a thread for it, searches the knowledge base and replies in your voice. Students can keep asking follow-ups in the same thread.</li>
          <li>It only answers from what is in the knowledge base. If it isn&apos;t sure, the question goes to the <b>Review queue</b> and is posted in your review channel.</li>
          <li>Students can mark an answer as not helpful. That also sends it to the Review queue.</li>
        </ol>
        <p>Content you delete or edit is forgotten straight away. The bot won&apos;t keep using old answers based on it.</p>
      </>
    ),
  },
  {
    id: "routine",
    title: "A simple weekly routine",
    body: (
      <ul>
        <li><b>Review queue:</b> answer anything pending. This is what makes the bot better over time.</li>
        <li><b>Overview:</b> look at common topics. If the same question keeps coming up, add a note about it.</li>
        <li><b>Knowledge base:</b> upload new lessons and remove outdated ones.</li>
        <li><b>Test bot:</b> ask a couple of questions about anything you just added.</li>
      </ul>
    ),
  },
  {
    id: "content",
    title: "Adding course content",
    body: (
      <>
        <ol>
          <li>Open <b>Knowledge base</b> and select the module on the left (or <b>General</b> for content that isn&apos;t part of a module).</li>
          <li>Drop files onto the upload box, or click <b>browse</b>. The box says which module they go into.</li>
          <li>Wait for the upload to finish. You can use other tabs meanwhile; the bar at the top shows progress. <b>Don&apos;t close or reload the page</b> until it&apos;s done.</li>
          <li>Each file then shows as <i>processing</i>. Videos are transcribed, which can take a few minutes each. The bot can use a file once it&apos;s ready.</li>
        </ol>
        <p>Supported: video (MP4, MOV, MKV, WebM…), audio (MP3, WAV, M4A…), PDF, Word, PowerPoint, images, text, Markdown and CSV. Files of several GB are fine.</p>
        <p>Use <b>Write note</b> for anything that isn&apos;t in a file: FAQs, policies, links, recommended tools. Give notes a clear title, because the bot uses it to find them.</p>
        <p>To fix a single mistake in a transcript, use the edit button on that file and change the text directly.</p>
      </>
    ),
  },
  {
    id: "modules",
    title: "Modules",
    body: (
      <>
        <p>Modules are shown in course order by their number. Click <b>New</b> next to &ldquo;Modules&rdquo; to add one, and fill in:</p>
        <ul>
          <li><b>Number:</b> the module&apos;s place in the course (1, 2, 3…). It&apos;s used for sorting and when students ask about &ldquo;module 5&rdquo;.</li>
          <li><b>Title</b> and <b>What it covers:</b> a sentence or two. The bot uses this for questions like &ldquo;what&apos;s in module 3?&rdquo;.</li>
        </ul>
        <p>To move a file to another module, edit the file and pick the new module.</p>
      </>
    ),
  },
  {
    id: "review",
    title: "Answering the review queue",
    body: (
      <ul>
        <li><b>Write answer:</b> the bot&apos;s draft is filled in for you to fix. With &ldquo;Post to the student in Discord&rdquo; ticked, your reply goes to their thread. Leave &ldquo;Save to knowledge base&rdquo; ticked, and the bot uses your answer for similar questions later.</li>
        <li><b>Assistant&apos;s reply was fine:</b> clears the item without changing anything.</li>
        <li>Write answers as you&apos;d say them. They also help the bot copy your tone.</li>
      </ul>
    ),
  },
  {
    id: "corrections",
    title: "Fixing an answer that was already sent",
    body: (
      <>
        <ol>
          <li>Open <b>Sent answers</b> and find the question (search by words or the student&apos;s name).</li>
          <li>Click <b>Edit</b> next to the bot&apos;s answer, or next to your own reply.</li>
          <li>Change the text and click <b>Update in Discord</b>. The student&apos;s message is replaced and Discord marks it as edited.</li>
        </ol>
        <p>The bot also uses the corrected answer for follow-ups in that thread. Tick <b>Also save to the knowledge base</b> so it answers the same question correctly for everyone.</p>
        <p>Editing doesn&apos;t notify the student. If the correction matters, add a short message in their thread too.</p>
        <p>Answers sent before this feature was added can be edited if they were a single message. Long ones that were split into several messages can&apos;t.</p>
      </>
    ),
  },
  {
    id: "voice",
    title: "Voice & settings",
    body: (
      <ul>
        <li><b>Persona:</b> who the assistant is and how it talks. Add phrases you use and things you never say.</li>
        <li><b>Writing samples:</b> paste 3 to 6 real replies you&apos;ve sent students, separated by a line with <code>---</code>. This has the biggest effect on sounding like you.</li>
        <li><b>Review threshold:</b> answers with confidence below this go to the Review queue. Raise it to check more answers, lower it to check fewer.</li>
        <li>Use <b>Test bot</b> after any change to hear how it sounds.</li>
      </ul>
    ),
  },
  {
    id: "discord",
    title: "Discord setup",
    body: (
      <ul>
        <li>The bot only answers in the <b>Q&amp;A channel</b> (<code>DISCORD_QA_CHANNEL_ID</code>). Flagged questions are posted in the <b>review channel</b> (<code>DISCORD_REVIEW_CHANNEL_ID</code>).</li>
        <li><b>Who can ask:</b> if <code>DISCORD_MENTEE_ROLE_ID</code> is empty, everyone in the server can ask. If it&apos;s set, only members with that role can.</li>
        <li>In the bot&apos;s channels it needs: View Channel, Send Messages, Create Public Threads, Send Messages in Threads and Read Message History.</li>
        <li><b>Admins and the server owner</b> can post in a student&apos;s thread without the bot replying. Mention the bot to ask it something. Messages in the Q&amp;A channel that start with <code>!</code> are ignored, so use that for announcements.</li>
        <li>These settings live in the server&apos;s <code>.env</code> file. <b>Voice &amp; settings → Connection status</b> shows which ones are filled in.</li>
      </ul>
    ),
  },
  {
    id: "troubleshooting",
    title: "Troubleshooting",
    body: (
      <dl>
        <dt>An upload failed</dt>
        <dd>Short connection drops are retried automatically. If a row still shows an error, click its retry button to upload that file again.</dd>
        <dt>A file shows an error after uploading</dt>
        <dd>Read the error under the file. Usually the file is damaged or in an unusual format; convert it (for example to MP4 or PDF) and upload it again.</dd>
        <dt>A file is stuck on processing</dt>
        <dd>Long videos can take a while. If the server restarts, processing picks up again by itself.</dd>
        <dt>The bot gives a wrong or vague answer</dt>
        <dd>Check that the content is actually uploaded and in the right module. If it&apos;s missing, add a note. Then answer the question in the Review queue so it&apos;s right next time.</dd>
        <dt>The bot says a member can&apos;t ask</dt>
        <dd>Either give them the member role, or leave <code>DISCORD_MENTEE_ROLE_ID</code> empty so everyone can ask.</dd>
        <dt>The bot doesn&apos;t reply at all</dt>
        <dd>Check that it&apos;s online in Discord, that the question is in the Q&amp;A channel, and that it has the channel permissions listed above.</dd>
      </dl>
    ),
  },
  {
    id: "server",
    title: "Updating the server",
    body: (
      <>
        <p>After new code is pushed to GitHub, run this on the VPS to rebuild and restart:</p>
        <pre>ssh root@187.7.22.164 &quot;cd /docker/discord-bot &amp;&amp; git pull &amp;&amp; docker compose up -d --build&quot;</pre>
        <p>After changing the <code>.env</code> file, restart without rebuilding:</p>
        <pre>ssh root@187.7.22.164 &quot;cd /docker/discord-bot &amp;&amp; docker compose up -d --force-recreate&quot;</pre>
        <p>Uploaded content and settings are kept across restarts and updates. Uploads in progress are lost, so avoid updating while uploading.</p>
      </>
    ),
  },
];

export default function GuideTab({ onStartTour, onSelect }: { onStartTour: () => void; onSelect: (t: Tab) => void }) {
  return (
    <div>
      <PageHeader
        title="Admin guide"
        description="How the assistant works and how to keep it accurate."
        actions={
          <button onClick={onStartTour} className="btn-secondary">
            <PlayCircle className="w-4 h-4" strokeWidth={1.75} /> Take the tour
          </button>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-[200px_minmax(0,1fr)] gap-6 lg:gap-10">
        <nav aria-label="Guide sections" className="hidden lg:block">
          <ul className="sticky top-6 space-y-px text-[13px]">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a href={`#guide-${s.id}`} className="block px-2 py-1.5 rounded-md text-muted hover:text-fg hover:bg-raised">
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 max-w-2xl">
          {SECTIONS.map((s) => (
            <section key={s.id} id={`guide-${s.id}`} className="guide-prose scroll-mt-16 py-6 first:pt-0 border-t border-line first:border-t-0">
              <h2 className="section-title text-[15px] mb-3">{s.title}</h2>
              {s.body}
            </section>
          ))}
          <p className="pt-6 border-t border-line text-xs text-subtle">
            Something missing here?{" "}
            <button onClick={() => onSelect("playground")} className="underline underline-offset-2 hover:text-fg">
              Try it in Test bot
            </button>{" "}
            first. Most answer problems come down to missing content.
          </p>
        </div>
      </div>
    </div>
  );
}
