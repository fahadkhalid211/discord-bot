"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { api, jsonBody, moduleName, timeAgo, PageHeader, Badge, Empty, cx } from "./ui";

export default function ReviewTab({ flagged, modules, reload }: { flagged: any[]; modules: any[]; reload: () => void }) {
  const [view, setView] = useState<"pending" | "done">("pending");
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<any>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);

  const pending = flagged.filter((q) => q.status === "pending");
  const done = flagged.filter((q) => q.status !== "pending");
  const list = view === "pending" ? pending : done;

  const start = (q: any) => {
    setOpen(q.question_id);
    setForm({ answer: q.bot_draft_answer || "", addToKb: true, postToDiscord: true, moduleId: "" });
  };

  const submit = async (q: any, action: "answer" | "dismiss") => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await api(
        "/api/dashboard/flagged",
        jsonBody({
          questionId: q.question_id,
          action,
          mentorAnswer: form.answer,
          addToKnowledgeBase: form.addToKb,
          postToDiscord: form.postToDiscord,
          moduleId: form.moduleId || null,
        })
      );
      const parts = [action === "dismiss" ? "Marked as answered correctly" : "Answer saved"];
      if (r.posted) parts.push("posted to the student in Discord");
      if (r.faqDocumentId) parts.push("added to the knowledge base");
      setNotice({ tone: "ok", text: parts.join(", ") + "." });
      setOpen(null);
      reload();
    } catch (e: any) {
      setNotice({ tone: "danger", text: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Review queue"
        description="Questions the assistant wasn't confident about, or that a student rated as not helpful. Your answer is posted to the student's thread and can be saved so the assistant knows it next time."
        actions={
          <div className="inline-flex p-0.5 rounded-md bg-surface border border-line" role="tablist">
            {(
              [
                ["pending", `Pending`, pending.length],
                ["done", `Handled`, done.length],
              ] as const
            ).map(([id, label, n]) => (
              <button
                key={id}
                role="tab"
                aria-selected={view === id}
                onClick={() => setView(id)}
                className={cx("h-7 px-3 rounded text-xs font-medium", view === id ? "bg-hover text-fg" : "text-subtle hover:text-fg")}
              >
                {label} <span className="font-mono text-subtle ml-1">{n}</span>
              </button>
            ))}
          </div>
        }
      />

      {notice && (
        <div className={cx("mb-4 px-4 py-2.5 rounded-md border text-sm", notice.tone === "ok" ? "border-ok/30 bg-ok/10 text-ok" : "border-danger/30 bg-danger/10 text-danger")}>
          {notice.text}
        </div>
      )}

      {list.length === 0 ? (
        <div className="card py-6">
          {view === "pending" ? (
            <Empty title="You're all caught up">
              New flagged questions will show up here and in your Discord review channel.
            </Empty>
          ) : (
            <Empty title="Nothing handled yet" />
          )}
        </div>
      ) : (
        <ul className="space-y-3">
          {list.map((q) => {
            const isOpen = open === q.question_id;
            return (
              <li key={q.question_id} className="card">
                <div className="p-5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-subtle">
                    <span className="text-muted font-medium">{q.user_name}</span>
                    <span>·</span>
                    <span>{q.topic || "General"}</span>
                    <span>·</span>
                    <span>{timeAgo(q.created_at)}</span>
                    {q.source === "playground" && <Badge>Test</Badge>}
                    <span className="ml-auto flex gap-1.5">
                      <Badge tone="warn">{Math.round(Number(q.confidence_score) * 100)}% confidence</Badge>
                      {q.status !== "pending" && <Badge tone="ok">{q.status === "dismissed" ? "Bot answer kept" : "Answered"}</Badge>}
                    </span>
                  </div>

                  <p className="mt-3 text-[15px] leading-relaxed text-fg">{q.question}</p>
                  {q.standalone_question && q.standalone_question !== q.question && (
                    <p className="mt-1 text-xs text-subtle">Interpreted as: {q.standalone_question}</p>
                  )}
                  <p className="mt-2 text-xs text-muted">
                    <span className="text-subtle">Reason:</span> {q.flag_reason || q.mentor_notes || "Low confidence"}
                  </p>

                  <details className="group mt-3 rounded-md border border-line bg-bg">
                    <summary className="flex items-center justify-between cursor-pointer list-none px-3 py-2 text-xs font-medium text-muted hover:text-fg">
                      Assistant&apos;s reply
                      <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
                    </summary>
                    <p className="px-3 pb-3 text-sm text-muted whitespace-pre-wrap leading-relaxed">{q.bot_draft_answer}</p>
                  </details>

                  {q.mentor_answer && (
                    <div className="mt-3 rounded-md border border-ok/25 bg-ok/5 px-3 py-2.5">
                      <div className="text-xs font-medium text-ok mb-1">Your answer</div>
                      <p className="text-sm text-fg whitespace-pre-wrap leading-relaxed">{q.mentor_answer}</p>
                    </div>
                  )}

                  {!isOpen && q.status === "pending" && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button onClick={() => start(q)} className="btn-primary">Write answer</button>
                      <button disabled={busy} onClick={() => submit(q, "dismiss")} className="btn-secondary">Assistant&apos;s reply was fine</button>
                    </div>
                  )}
                </div>

                {isOpen && (
                  <div className="border-t border-line p-5 space-y-4 bg-bg/40">
                    <div>
                      <label className="label" htmlFor={`ans-${q.question_id}`}>Your answer</label>
                      <textarea
                        id={`ans-${q.question_id}`}
                        rows={7}
                        className="field leading-relaxed"
                        value={form.answer}
                        onChange={(e) => setForm({ ...form, answer: e.target.value })}
                        placeholder="Write it the way you'd say it…"
                      />
                      <p className="text-xs text-subtle mt-1">Pre-filled with the assistant&apos;s reply so you can edit instead of starting from scratch.</p>
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3 text-sm text-muted">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={form.postToDiscord} onChange={(e) => setForm({ ...form, postToDiscord: e.target.checked })} /> Post to the student in Discord
                      </label>
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={form.addToKb} onChange={(e) => setForm({ ...form, addToKb: e.target.checked })} /> Save to knowledge base
                      </label>
                      {form.addToKb && (
                        <select aria-label="Module for FAQ" className="field sm:w-56 sm:ml-auto" value={form.moduleId} onChange={(e) => setForm({ ...form, moduleId: e.target.value })}>
                          <option value="">General (no module)</option>
                          {modules.map((m) => <option key={m.id} value={m.id}>{moduleName(m)}</option>)}
                        </select>
                      )}
                    </div>
                    <div className="flex justify-end gap-2">
                      <button onClick={() => setOpen(null)} className="btn-ghost">Cancel</button>
                      <button disabled={busy || !form.answer?.trim()} onClick={() => submit(q, "answer")} className="btn-primary">
                        {busy ? "Saving…" : "Save answer"}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
