"use client";

import { useState } from "react";
import { api, jsonBody, Modal, cx } from "./ui";

type Scope = "knowledge" | "conversations" | "all";

const OPTIONS: Array<{ id: Scope; title: string; detail: string }> = [
  { id: "knowledge", title: "Knowledge base", detail: "All modules, uploaded files, notes and FAQs. Stops any Google Drive imports in progress." },
  { id: "conversations", title: "Questions & reviews", detail: "Question history, analytics, ratings and the review queue." },
  { id: "all", title: "Everything", detail: "Both of the above. Persona, writing samples and threshold are kept." },
];

export default function DangerZone({ onDone }: { onDone: () => void }) {
  const [scope, setScope] = useState<Scope | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: "ok" | "danger"; text: string } | null>(null);

  const chosen = OPTIONS.find((o) => o.id === scope);

  const run = async () => {
    if (!scope) return;
    setBusy(true);
    try {
      const r = await api("/api/dashboard/reset", jsonBody({ scope, confirm: typed }));
      setResult({ tone: "ok", text: `${chosen!.title} removed.${r.backup ? ` A backup was saved on the server as ${r.backup}.` : ""}` });
      setScope(null);
      setTyped("");
      onDone();
    } catch (e: any) {
      setResult({ tone: "danger", text: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="py-6 border-t border-line grid grid-cols-1 lg:grid-cols-3 gap-3 lg:gap-8">
      <div>
        <h2 className="section-title text-danger">Danger zone</h2>
        <p className="section-desc leading-relaxed">Permanently remove data from the assistant. A copy of the database is saved on the server first.</p>
      </div>
      <div className="lg:col-span-2 space-y-3">
        <ul className="divide-y divide-line rounded-md border border-line">
          {OPTIONS.map((o) => (
            <li key={o.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-3 py-3">
              <div>
                <div className="text-sm text-fg">Remove {o.title.toLowerCase()}</div>
                <div className="text-xs text-subtle mt-0.5">{o.detail}</div>
              </div>
              <button
                onClick={() => { setScope(o.id); setTyped(""); setResult(null); }}
                className={cx("btn shrink-0 border", o.id === "all" ? "bg-danger text-white border-danger hover:bg-danger/90" : "border-danger/40 text-danger hover:bg-danger/10")}
              >
                {o.id === "all" ? "Remove all data" : "Remove"}
              </button>
            </li>
          ))}
        </ul>
        {result && (
          <div className={cx("px-3 py-2 rounded-md border text-sm", result.tone === "ok" ? "border-ok/30 bg-ok/10 text-ok" : "border-danger/30 bg-danger/10 text-danger")}>
            {result.text}
          </div>
        )}
      </div>

      {chosen && (
        <Modal
          title={`Remove ${chosen.title.toLowerCase()}?`}
          onClose={() => !busy && setScope(null)}
          footer={
            <>
              <button onClick={() => setScope(null)} disabled={busy} className="btn-ghost">Cancel</button>
              <button onClick={run} disabled={busy || typed !== "DELETE"} className="btn bg-danger text-white hover:bg-danger/90">
                {busy ? "Removing…" : "Remove permanently"}
              </button>
            </>
          }
        >
          <div className="p-5 space-y-4">
            <p className="text-sm text-muted">{chosen.detail} This can't be undone from the dashboard.</p>
            <div>
              <label className="label" htmlFor="confirm-delete">Type <span className="font-mono text-fg">DELETE</span> to confirm</label>
              <input id="confirm-delete" autoFocus autoComplete="off" className="field font-mono" value={typed} onChange={(e) => setTyped(e.target.value)} />
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
