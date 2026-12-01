"use client";

import { useRef, useState, useEffect } from "react";
import { ArrowUp, RotateCcw } from "lucide-react";
import { api, jsonBody, ConfidenceBadge, PageHeader, cx } from "./ui";

interface Msg {
  role: "user" | "bot";
  text: string;
  confidence?: number;
  flagged?: boolean;
  modules?: string[];
  error?: boolean;
}

const SUGGESTIONS = [
  "How should I price my listing when I'm just starting?",
  "A guest left 3 stars saying it was dirty. Should I reply?",
  "Is a $150 cleaning fee too high for a $95/night place?",
];

const newId = () => Math.random().toString(36).slice(2);

/** Minimal, safe rendering of the Discord markdown the bot produces: **bold**, bullets, paragraphs. */
function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i} className="font-semibold text-fg">{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>
  );
}

function Markdown({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/);
  return (
    <div className="space-y-2.5">
      {blocks.map((block, bi) => {
        const lines = block.split("\n");
        if (lines.every((l) => /^\s*([-•*]|\d+\.)\s+/.test(l))) {
          return (
            <ul key={bi} className="space-y-1 pl-4 list-disc marker:text-subtle">
              {lines.map((l, li) => <li key={li}>{inline(l.replace(/^\s*([-•*]|\d+\.)\s+/, ""))}</li>)}
            </ul>
          );
        }
        return (
          <p key={bi}>
            {lines.map((l, li) => (
              <span key={li}>{li > 0 && <br />}{inline(l.replace(/^#{1,3}\s+/, ""))}</span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

export default function PlaygroundTab() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [conv, setConv] = useState(newId);
  const endRef = useRef<HTMLDivElement>(null);

  // Block body: scrollIntoView can return a Promise in newer browsers, and an
  // effect must return nothing or a cleanup function.
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs, busy]);

  const ask = async (text: string) => {
    const question = text.trim();
    if (!question || busy) return;
    setQ("");
    setMsgs((m) => [...m, { role: "user", text: question }]);
    setBusy(true);
    try {
      const r = await api("/api/dashboard/playground", jsonBody({ question, conversationId: conv }));
      // Discord's "-# " small-text footer is shown separately here.
      const body = String(r.message || "").replace(/\n*-# [\s\S]*$/, "").trim();
      setMsgs((m) => [...m, { role: "bot", text: body, confidence: r.confidenceScore, flagged: r.isFlagged, modules: r.referencedModules }]);
    } catch (err: any) {
      setMsgs((m) => [...m, { role: "bot", text: err.message, error: true }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Test bot"
        description="Ask questions the way a student would. Uses the same pipeline as Discord, including follow-up memory. Test questions are excluded from analytics."
        actions={
          <button
            onClick={() => {
              setMsgs([]);
              setConv(newId());
            }}
            disabled={!msgs.length}
            className="btn-secondary"
          >
            <RotateCcw className="w-4 h-4" /> New conversation
          </button>
        }
      />

      <div className="card flex flex-col h-[calc(100dvh-15rem)] min-h-[420px] lg:h-[calc(100dvh-14rem)]">
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5">
          {!msgs.length && (
            <div className="h-full flex flex-col items-center justify-center text-center">
              <p className="text-sm text-muted">Try one of these, then ask a follow-up.</p>
              <div className="mt-4 flex flex-col gap-2 w-full max-w-md">
                {SUGGESTIONS.map((s) => (
                  <button key={s} onClick={() => ask(s)} className="text-left text-sm px-3.5 py-2.5 rounded-md border border-line bg-bg hover:bg-raised text-muted hover:text-fg transition-colors">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {msgs.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="flex justify-end">
                <div className="max-w-[85%] sm:max-w-[70%] rounded-lg rounded-br-sm bg-accent/15 border border-accent/25 px-3.5 py-2 text-sm text-fg whitespace-pre-wrap">{m.text}</div>
              </div>
            ) : (
              <div key={i} className="flex gap-3 max-w-[95%] sm:max-w-[85%]">
                <div className="w-7 h-7 shrink-0 rounded-md bg-raised border border-line flex items-center justify-center text-2xs font-semibold text-muted">AI</div>
                <div className="min-w-0">
                  <div className={cx("text-sm leading-relaxed", m.error ? "text-danger" : "text-fg/90")}>
                    {m.error ? m.text : <Markdown text={m.text} />}
                  </div>
                  {m.confidence !== undefined && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <ConfidenceBadge score={m.confidence} flagged={!!m.flagged} />
                      {m.modules?.map((mod) => (
                        <span key={mod} className="text-xs text-subtle">{mod}</span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )
          )}

          {busy && (
            <div className="flex gap-3 items-center">
              <div className="w-7 h-7 shrink-0 rounded-md bg-raised border border-line flex items-center justify-center text-2xs font-semibold text-muted">AI</div>
              <div className="flex gap-1" aria-label="Thinking">
                {[0, 150, 300].map((d) => (
                  <span key={d} className="w-1.5 h-1.5 rounded-full bg-subtle animate-pulse" style={{ animationDelay: `${d}ms` }} />
                ))}
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(q);
          }}
          className="border-t border-line p-3 flex gap-2"
        >
          <input aria-label="Question" className="field h-10" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask like a student…" />
          <button disabled={busy || !q.trim()} className="btn-primary h-10 w-10 px-0 shrink-0" aria-label="Send">
            <ArrowUp className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
