"use client";

import { useState } from "react";
import { Check, Minus } from "lucide-react";
import { api, jsonBody, PageHeader, cx } from "./ui";
import DangerZone from "./DangerZone";

export default function SettingsTab({ settings, reload }: { settings: any; reload: () => void }) {
  const [prompt, setPrompt] = useState(settings?.mentor_prompt || "");
  const [samples, setSamples] = useState(settings?.writing_samples || "");
  const [threshold, setThreshold] = useState(settings?.confidence_threshold || "0.70");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const dirty = prompt !== settings.mentor_prompt || samples !== settings.writing_samples || threshold !== settings.confidence_threshold;

  const save = async () => {
    setSaving(true);
    await api("/api/dashboard/settings", jsonBody({ mentor_prompt: prompt, writing_samples: samples, confidence_threshold: threshold }));
    setSaving(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
    reload();
  };

  const cfg = settings?.config || {};
  // Member role is optional: empty means everyone in the server can ask, which is a valid setup.
  const checks: Array<[string, boolean, string, string?]> = [
    ["Groq API key", cfg.groq, "GROQ_API_KEY"],
    ["Discord bot token", cfg.botToken, "DISCORD_BOT_TOKEN"],
    ["Q&A channel", cfg.qaChannel, "DISCORD_QA_CHANNEL_ID"],
    ["Review channel", cfg.reviewChannel, "DISCORD_REVIEW_CHANNEL_ID"],
    ["Member role", true, "DISCORD_MENTEE_ROLE_ID", cfg.menteeRole ? "Only members with this role can ask" : "Not set: everyone in the server can ask"],
  ];

  return (
    <div>
      <PageHeader
        title="Voice & settings"
        description="How the bot sounds, and when it hands questions to you."
        actions={
          <>
            {saved && <span className="text-xs text-ok">Saved</span>}
            <button onClick={save} disabled={saving || !dirty} className="btn-primary">{saving ? "Saving…" : "Save changes"}</button>
          </>
        }
      />

      <div>
        <Section title="Persona" description="Who the assistant is and how it explains things — your personality, phrases you use, what you never say.">
          <textarea aria-label="Persona" rows={9} value={prompt} onChange={(e) => setPrompt(e.target.value)} className="field font-mono text-[13px] leading-relaxed" />
          <button onClick={() => setPrompt(settings.default_prompt)} className="mt-2 text-xs text-subtle hover:text-fg">Reset to default</button>
        </Section>

        <Section
          title="Writing samples"
          description="The biggest factor in sounding like you. Paste 3–6 real replies you've written to students, separated by a line with ---. The assistant copies the voice, not the content. Answers you write in the review queue are used automatically too."
        >
          <textarea
            aria-label="Writing samples"
            rows={10}
            value={samples}
            onChange={(e) => setSamples(e.target.value)}
            className="field leading-relaxed"
            placeholder={"Honestly the first thing I'd fix is your cover photo…\n---\nSo with cleaning fees, here's how I think about it…"}
          />
        </Section>

        <Section title="Review threshold" description="Questions answered with confidence below this go to your review queue. Raise it to review more.">
          <div className="flex items-center gap-4">
            <input aria-label="Confidence threshold" type="range" min="0.4" max="0.95" step="0.05" value={threshold} onChange={(e) => setThreshold(e.target.value)} className="flex-1" />
            <span className="w-12 text-right font-mono text-sm text-fg">{Math.round(parseFloat(threshold) * 100)}%</span>
          </div>
        </Section>

        <Section title="Connection status" description="Read from the server's .env file.">
          <ul className="divide-y divide-line rounded-md border border-line">
            {checks.map(([label, ok, env, note]) => (
              <li key={env} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <span className="flex items-center gap-2.5">
                  <span className={cx("w-5 h-5 rounded-full flex items-center justify-center", ok ? "bg-ok/15 text-ok" : "bg-raised text-subtle")}>
                    {ok ? <Check className="w-3 h-3" /> : <Minus className="w-3 h-3" />}
                  </span>
                  <span className={ok ? "text-fg" : "text-muted"}>
                    {label}
                    {note && <span className="block text-xs text-subtle">{note}</span>}
                  </span>
                </span>
                <code className="text-xs font-mono text-subtle truncate">{env}</code>
              </li>
            ))}
          </ul>
        </Section>

        <DangerZone onDone={reload} />
      </div>
    </div>
  );
}

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="py-6 first:pt-0 border-t border-line first:border-t-0 grid grid-cols-1 lg:grid-cols-3 gap-3 lg:gap-8">
      <div>
        <h2 className="section-title">{title}</h2>
        <p className="section-desc leading-relaxed">{description}</p>
      </div>
      <div className="lg:col-span-2">{children}</div>
    </section>
  );
}
