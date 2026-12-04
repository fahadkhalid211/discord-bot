"use client";

import { useCallback, useEffect, useState } from "react";
import { Pencil, Search, Loader2 } from "lucide-react";
import { api, jsonBody, Badge, Empty, Modal, ModuleSelect, PageHeader, timeAgo } from "./ui";

/**
 * Every answer sent to students in Discord, newest first. An admin can correct one: the original
 * Discord message is edited in place (Discord marks it "edited"), and the bot remembers the
 * corrected answer for follow-ups in that thread.
 */

type Which = "bot" | "mentor";

// The bot appends a description of attached images to the question; show a tag instead.
const IMAGE_NOTE = /\s*\[Student attached (?:an image|images):[\s\S]*\]\s*$/;
const questionText = (q: string) => String(q || "").replace(IMAGE_NOTE, "").trim() || "(image only)";
const hasImage = (q: string) => IMAGE_NOTE.test(String(q || ""));

export default function AnswersTab({ modules }: { modules: any[] }) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<any[] | null>(null);
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [editing, setEditing] = useState<{ item: any; which: Which } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (q: string, offset = 0) => {
    const r = await api(`/api/dashboard/answers?q=${encodeURIComponent(q)}&offset=${offset}`);
    setItems((prev) => (offset ? [...(prev || []), ...r.items] : r.items));
    setMore(!!r.more);
  }, []);

  // Search as you type, with a short pause.
  useEffect(() => {
    const t = setTimeout(() => load(query).catch(() => setItems([])), query ? 300 : 0);
    return () => clearTimeout(t);
  }, [query, load]);

  return (
    <div>
      <PageHeader
        title="Sent answers"
        description="Everything the bot and you have answered in Discord. Fix a wrong answer and the student's message is updated."
      />

      <div className="relative mb-4 max-w-md">
        <Search className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search questions, answers or students"
          aria-label="Search answers"
          className="field pl-9"
        />
      </div>

      {notice && (
        <div className="mb-4 rounded-md border border-ok/25 bg-ok/5 px-3 py-2 text-xs text-ok flex items-center justify-between">
          {notice}
          <button onClick={() => setNotice(null)} className="text-subtle hover:text-fg">Dismiss</button>
        </div>
      )}

      {items === null ? (
        <div className="py-10 flex justify-center text-subtle">
          <Loader2 className="w-4 h-4 animate-spin" />
        </div>
      ) : !items.length ? (
        <Empty title={query ? "No matches" : "No answers yet"}>
          {query ? "Try other words." : "Answers the bot sends in Discord show up here."}
        </Empty>
      ) : (
        <ul className="border-t border-line divide-y divide-line">
          {items.map((a) => (
            <li key={a.id} className="py-4">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-subtle">
                <span className="text-muted font-medium">{a.user_name}</span>
                <span>·</span>
                <span>{timeAgo(a.created_at)}</span>
                {a.source === "slash" && <span>· /ask</span>}
                {hasImage(a.question) && <span>· with image</span>}
                <span className="ml-auto flex gap-1.5">
                  {Number(a.feedback) === -1 && <Badge tone="danger">Not helpful</Badge>}
                  {Number(a.is_flagged) === 1 && a.review_status === "pending" && <Badge tone="warn">In review</Badge>}
                  {a.answer_edited_at && <Badge>Edited</Badge>}
                </span>
              </div>
              <p className="mt-1.5 text-[13px] text-fg font-medium">{questionText(a.question)}</p>

              <div className="mt-2 flex items-start gap-3">
                <p className="flex-1 min-w-0 text-[13px] text-muted leading-relaxed line-clamp-3 whitespace-pre-wrap">{a.answer}</p>
                {Number(a.has_bot_message) === 1 && (
                  <button onClick={() => setEditing({ item: a, which: "bot" })} className="btn-ghost shrink-0" aria-label="Edit the bot's answer">
                    <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} /> Edit
                  </button>
                )}
              </div>

              {a.mentor_answer && (
                <div className="mt-2 flex items-start gap-3 rounded-md border border-line bg-surface px-3 py-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-2xs text-subtle mb-0.5">
                      Your reply{a.mentor_edited_at ? " · edited" : ""}
                    </div>
                    <p className="text-[13px] text-fg leading-relaxed line-clamp-3 whitespace-pre-wrap">{a.mentor_answer}</p>
                  </div>
                  {Number(a.has_mentor_message) === 1 && (
                    <button onClick={() => setEditing({ item: a, which: "mentor" })} className="btn-ghost shrink-0" aria-label="Edit your reply">
                      <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} /> Edit
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {more && (
        <div className="pt-4 flex justify-center">
          <button
            disabled={loadingMore}
            onClick={async () => {
              setLoadingMore(true);
              await load(query, items?.length || 0).catch(() => {});
              setLoadingMore(false);
            }}
            className="btn-secondary"
          >
            {loadingMore ? "Loading…" : "Show more"}
          </button>
        </div>
      )}

      {editing && (
        <EditAnswer
          item={editing.item}
          which={editing.which}
          modules={modules}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            setEditing(null);
            setNotice(msg);
            load(query).catch(() => {});
          }}
        />
      )}
    </div>
  );
}

function EditAnswer({ item, which, modules, onClose, onSaved }: { item: any; which: Which; modules: any[]; onClose: () => void; onSaved: (msg: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const [original, setOriginal] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveToKb, setSaveToKb] = useState(false);
  const [moduleId, setModuleId] = useState("");

  // Load the text exactly as it is in Discord right now.
  useEffect(() => {
    api(`/api/dashboard/answers?id=${encodeURIComponent(item.id)}&which=${which}`)
      .then((r) => {
        if (r.ok) {
          setText(r.text);
          setOriginal(r.text);
        } else setProblem(r.reason);
      })
      .catch((e) => setProblem(e.message));
  }, [item.id, which]);

  const save = async () => {
    if (!text?.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await api("/api/dashboard/answers", jsonBody({ id: item.id, which, text, saveToKnowledgeBase: which === "bot" && saveToKb, moduleId: moduleId || null }, "PATCH"));
      onSaved(`Updated in Discord${which === "bot" && saveToKb ? " and saved to the knowledge base" : ""}.`);
    } catch (e: any) {
      setError(e.message);
      setSaving(false);
    }
  };

  return (
    <Modal
      wide
      title={which === "bot" ? "Edit the bot's answer" : "Edit your reply"}
      subtitle={questionText(item.question)}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose} className="btn-ghost">Cancel</button>
          <button onClick={save} disabled={saving || !text?.trim() || text === original} className="btn-primary">
            {saving ? "Updating…" : "Update in Discord"}
          </button>
        </>
      }
    >
      <div className="p-5 space-y-4">
        {problem ? (
          <p className="text-sm text-warn">{problem}</p>
        ) : text === null ? (
          <div className="py-8 flex justify-center text-subtle">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
        ) : (
          <>
            <p className="text-xs text-subtle">
              This is the message as the student sees it. Saving replaces it in Discord (it shows as edited), and the bot uses the corrected version for follow-up questions in that thread.
            </p>
            <textarea aria-label="Answer text" rows={12} value={text} onChange={(e) => setText(e.target.value)} className="field leading-relaxed" />
            {which === "bot" && (
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm text-muted">
                  <input type="checkbox" checked={saveToKb} onChange={(e) => setSaveToKb(e.target.checked)} /> Also save to the knowledge base, so the bot answers this correctly next time
                </label>
                {saveToKb && (
                  <div className="sm:w-72" aria-label="Module for FAQ">
                    <ModuleSelect modules={modules} value={moduleId} onChange={setModuleId} />
                  </div>
                )}
              </div>
            )}
            {which === "mentor" && <p className="text-xs text-subtle">If this reply was saved to the knowledge base, that copy is updated too.</p>}
          </>
        )}
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>
    </Modal>
  );
}
