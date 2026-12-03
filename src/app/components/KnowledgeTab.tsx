"use client";

import { useEffect, useMemo, useState } from "react";
import { NotebookPen, Trash2, Plus, Pencil, Loader2, AlertCircle, FolderDown, RotateCw } from "lucide-react";
import { api, jsonBody, moduleName, timeAgo, PageHeader, Empty, Modal, ProgressBar, progressPercent, cx } from "./ui";
import { sortModules, moduleNumberOf } from "@/lib/moduleOrder";
import DriveImportModal from "./DriveImportModal";
import Uploader from "./Uploader";

const TYPE_LABEL: Record<string, string> = { mentor_faq: "FAQ", note: "Note", md: "Markdown", docx: "Word", pptx: "Slides", pdf: "PDF", video: "Video", audio: "Audio", image: "Image" };

/** "all" = everything, "none" = files without a module, otherwise a module id. */
type Selection = string;

function readSelection(): Selection {
  if (typeof window === "undefined") return "all";
  return new URLSearchParams(window.location.search).get("module") || "all";
}

export default function KnowledgeTab({ modules: rawModules, documents, reload }: { modules: any[]; documents: any[]; reload: () => void }) {
  const modules = useMemo(() => sortModules(rawModules), [rawModules]);
  const [selected, setSelected] = useState<Selection>("all");
  const [moduleForm, setModuleForm] = useState<any>(null);
  const [noteForm, setNoteForm] = useState<any>(null);
  const [driveOpen, setDriveOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);

  // Keep the selected module in the address bar (?tab=knowledge&module=…) so a refresh keeps it.
  useEffect(() => setSelected(readSelection()), []);
  const select = (s: Selection) => {
    setSelected(s);
    const params = new URLSearchParams(window.location.search);
    params.set("tab", "knowledge");
    if (s === "all") params.delete("module");
    else params.set("module", s);
    window.history.replaceState(null, "", `/?${params.toString()}`);
  };

  // A module that was deleted (or not loaded yet) falls back to "All content".
  const current = modules.find((m) => m.id === selected) || null;
  const sel: Selection = selected === "all" || selected === "none" || current ? selected : "all";
  const targetModuleId = current ? current.id : ""; // where uploads/notes/imports go
  const targetLabel = current ? moduleName(current) : "General (no module)";

  // Poll while anything is still processing (videos can take a few minutes).
  const processing = documents.some((d) => d.status === "processing");
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(reload, 4000);
    return () => clearInterval(t);
  }, [processing, reload]);

  const counts = useMemo(() => {
    const byModule = new Map<string, number>();
    let general = 0;
    for (const d of documents) {
      if (d.module_id) byModule.set(d.module_id, (byModule.get(d.module_id) || 0) + 1);
      else general++;
    }
    return { byModule, general };
  }, [documents]);

  const saveModule = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await api("/api/dashboard/modules", jsonBody(moduleForm, moduleForm.id ? "PATCH" : "POST"));
    setModuleForm(null);
    if (!moduleForm.id && res?.id) select(res.id); // jump to the module you just created
    reload();
  };

  const deleteModule = async (m: any) => {
    if (!confirm(`Delete "${m.title}"? Its ${m.document_count} file(s) stay in the knowledge base as General.`)) return;
    await api(`/api/dashboard/modules?id=${m.id}`, { method: "DELETE" });
    setModuleForm(null);
    select("all");
    reload();
  };

  const saveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    setNoteForm({ ...noteForm, saving: true, error: "" });
    try {
      await api("/api/dashboard/notes", jsonBody({ title: noteForm.title, text: noteForm.text, moduleId: noteForm.moduleId || null }));
      setNoteForm(null);
      reload();
    } catch (err: any) {
      setNoteForm({ ...noteForm, saving: false, error: err.message });
    }
  };

  const deleteDoc = async (d: any) => {
    if (!confirm(`Remove "${d.title}" from the knowledge base?`)) return;
    await api(`/api/dashboard/documents?id=${d.id}`, { method: "DELETE" });
    reload();
  };

  const retryDrive = async (d: any) => {
    await api("/api/dashboard/gdrive", jsonBody({ action: "retry", documentId: d.id }));
    reload();
  };

  const cancelDriveQueue = async () => {
    await api("/api/dashboard/gdrive", jsonBody({ action: "cancel" }));
    reload();
  };

  const openEdit = async (id: string) => {
    const data = await api(`/api/dashboard/documents?id=${id}`);
    setEditing({ ...data.document, module_id: data.document.module_id || "", chunks: data.chunks.map((c: any) => ({ content: c.content, timestamp_info: c.timestamp_info })) });
  };

  const saveEdit = async () => {
    setEditing({ ...editing, saving: true });
    await api("/api/dashboard/documents", jsonBody({ id: editing.id, title: editing.title, module_id: editing.module_id || null, chunks: editing.chunks }, "PATCH"));
    setEditing(null);
    reload();
  };

  const setChunk = (i: number, patch: any) => {
    const n = [...editing.chunks];
    n[i] = { ...n[i], ...patch };
    setEditing({ ...editing, chunks: n });
  };

  const shown = documents
    .filter((d) => sel === "all" || (sel === "none" ? !d.module_id : d.module_id === sel))
    .sort((a, b) => String(a.title).localeCompare(String(b.title), undefined, { numeric: true, sensitivity: "base" }));
  const driveBusy = documents.some((d) => d.status === "processing" && String(d.source_url || "").startsWith("gdrive:"));

  const heading = current ? moduleName(current) : sel === "none" ? "General" : "All content";
  const subheading = current
    ? current.description && current.description !== "Imported from Google Drive"
      ? current.description
      : null
    : sel === "none"
      ? "Files that aren't in a module"
      : null;

  const NavRow = ({ id, number, label, count }: { id: Selection; number?: number | null; label: string; count: number }) => (
    <li>
      <button
        onClick={() => select(id)}
        aria-current={sel === id ? "true" : undefined}
        className={cx(
          "w-full flex items-center gap-2 h-8 px-2 rounded-md text-[13px] text-left transition-colors",
          sel === id ? "bg-hover text-fg" : "text-muted hover:text-fg hover:bg-raised"
        )}
      >
        <span className="w-6 shrink-0 font-mono text-2xs text-subtle tabular-nums">{number ?? ""}</span>
        <span className="flex-1 truncate">{label}</span>
        <span className="font-mono text-2xs text-subtle tabular-nums">{count}</span>
      </button>
    </li>
  );

  return (
    <div>
      <PageHeader
        title="Knowledge base"
        description={`${documents.length} files · ${modules.length} modules`}
        actions={
          <>
            <button onClick={() => setDriveOpen(true)} className="btn-secondary">
              <FolderDown className="w-4 h-4" strokeWidth={1.75} /> Import from Drive
            </button>
            <button onClick={() => setNoteForm({ title: "", text: "", moduleId: targetModuleId })} className="btn-secondary">
              <NotebookPen className="w-4 h-4" strokeWidth={1.75} /> Write note
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-[232px_minmax(0,1fr)] gap-6 lg:gap-8">
        {/* Module list (desktop) */}
        <nav aria-label="Modules" className="hidden lg:block">
          <div className="sticky top-6 max-h-[calc(100dvh-3rem)] overflow-y-auto -mx-2 px-2">
            <ul className="space-y-px">
              <NavRow id="all" label="All content" count={documents.length} />
              <NavRow id="none" label="General" count={counts.general} />
            </ul>
            <div className="flex items-center justify-between mt-5 mb-1 px-2">
              <span className="text-2xs text-subtle">Modules</span>
              <button onClick={() => setModuleForm({ title: "", module_number: "", description: "" })} className="text-2xs text-subtle hover:text-fg flex items-center gap-1">
                <Plus className="w-3 h-3" /> New
              </button>
            </div>
            {modules.length ? (
              <ul className="space-y-px">
                {modules.map((m) => (
                  <NavRow
                    key={m.id}
                    id={m.id}
                    number={moduleNumberOf(m)}
                    label={/^module\s*\d+$/i.test(m.title) ? m.title : m.title.replace(/^module\s*#?\d+\s*[-–—:.]?\s*/i, "") || m.title}
                    count={counts.byModule.get(m.id) || 0}
                  />
                ))}
              </ul>
            ) : (
              <p className="px-2 py-2 text-xs text-subtle">No modules yet.</p>
            )}
          </div>
        </nav>

        <div className="min-w-0 space-y-5">
          {/* Module picker (mobile) */}
          <div className="lg:hidden flex items-center gap-2">
            <select aria-label="Show module" value={sel} onChange={(e) => select(e.target.value)} className="field">
              <option value="all">All content ({documents.length})</option>
              <option value="none">General ({counts.general})</option>
              {modules.map((m) => (
                <option key={m.id} value={m.id}>
                  {moduleName(m)} ({counts.byModule.get(m.id) || 0})
                </option>
              ))}
            </select>
            <button onClick={() => setModuleForm({ title: "", module_number: "", description: "" })} className="btn-secondary shrink-0" aria-label="New module">
              <Plus className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-fg truncate">{heading}</h2>
              <p className="text-xs text-subtle mt-0.5">
                {shown.length} file{shown.length === 1 ? "" : "s"}
                {current && <> · <span className="font-mono">{current.chunk_count}</span> section{Number(current.chunk_count) === 1 ? "" : "s"}</>}
                {subheading && <> · {subheading}</>}
                {driveBusy && (
                  <button onClick={cancelDriveQueue} className="ml-2 text-danger hover:underline">
                    Cancel Drive queue
                  </button>
                )}
              </p>
            </div>
            {current && (
              <button onClick={() => setModuleForm({ ...current, module_number: current.module_number ?? "" })} className="btn-ghost shrink-0">
                <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} /> Edit module
              </button>
            )}
          </div>

          <Uploader moduleId={targetModuleId} targetLabel={targetLabel} />

          {shown.length ? (
            <ul className="border-t border-line divide-y divide-line">
              {shown.map((d) => (
                <li key={d.id} className="group py-2.5 flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] text-fg truncate">{d.title}</div>
                    <div className="text-xs text-subtle mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{TYPE_LABEL[d.file_type] || String(d.file_type || "").toUpperCase()}</span>
                      {sel === "all" && d.module_title && <span className="text-muted">{moduleName({ module_number: d.module_number, title: d.module_title })}</span>}
                      {d.status === "ready" && <span><span className="font-mono">{d.chunk_count}</span> section{Number(d.chunk_count) === 1 ? "" : "s"}</span>}
                      <span>{timeAgo(d.created_at)}</span>
                    </div>
                    {d.status === "processing" && (
                      <div className="mt-1.5 max-w-md">
                        <div className="flex items-center justify-between gap-3 text-xs text-muted">
                          <span className="flex items-center gap-1.5 min-w-0"><Loader2 className="w-3 h-3 animate-spin shrink-0" /> <span className="truncate">{d.progress || "Processing"}</span></span>
                          {progressPercent(d.progress) !== null && <span className="font-mono shrink-0">{progressPercent(d.progress)}%</span>}
                        </div>
                        <ProgressBar value={progressPercent(d.progress)} className="mt-1" />
                      </div>
                    )}
                    {d.status === "error" && (
                      <div className="text-xs text-danger flex items-start gap-1.5 mt-1"><AlertCircle className="w-3 h-3 mt-0.5 shrink-0" /> {d.error}</div>
                    )}
                  </div>
                  <div className="flex items-center shrink-0 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-within:opacity-100 transition-opacity">
                    {d.status === "error" && String(d.source_url || "").startsWith("gdrive:") && (
                      <button onClick={() => retryDrive(d)} className="btn-icon" aria-label={`Retry ${d.title}`} title="Retry Drive import"><RotateCw className="w-4 h-4" strokeWidth={1.75} /></button>
                    )}
                    {d.status === "ready" && (
                      <button onClick={() => openEdit(d.id)} className="btn-icon" aria-label={`Edit ${d.title}`} title="Edit"><Pencil className="w-4 h-4" strokeWidth={1.75} /></button>
                    )}
                    <button onClick={() => deleteDoc(d)} className="btn-icon hover:!text-danger" aria-label={`Delete ${d.title}`} title="Delete"><Trash2 className="w-4 h-4" strokeWidth={1.75} /></button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="border-t border-line">
              <Empty title={current ? `Nothing in ${moduleName(current)} yet` : "No files here"}>Drop files above, import from Drive, or write a note.</Empty>
            </div>
          )}
        </div>
      </div>

      {moduleForm && (
        <Modal
          title={moduleForm.id ? "Edit module" : "New module"}
          onClose={() => setModuleForm(null)}
          footer={
            <>
              {moduleForm.id && <button type="button" onClick={() => deleteModule(moduleForm)} className="btn-ghost text-danger mr-auto">Delete</button>}
              <button type="button" onClick={() => setModuleForm(null)} className="btn-ghost">Cancel</button>
              <button form="module-form" className="btn-primary">{moduleForm.id ? "Save" : "Create module"}</button>
            </>
          }
        >
          <form id="module-form" onSubmit={saveModule} className="p-5 space-y-4">
            <div className="grid grid-cols-4 gap-3">
              <div>
                <label className="label" htmlFor="mod-num">Number</label>
                <input id="mod-num" className="field" type="number" placeholder="1" value={moduleForm.module_number ?? ""} onChange={(e) => setModuleForm({ ...moduleForm, module_number: e.target.value })} />
              </div>
              <div className="col-span-3">
                <label className="label" htmlFor="mod-title">Title</label>
                <input id="mod-title" className="field" required placeholder="Pricing & Revenue" value={moduleForm.title} onChange={(e) => setModuleForm({ ...moduleForm, title: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="mod-desc">What it covers</label>
              <textarea id="mod-desc" rows={3} className="field" placeholder="Base price, dynamic pricing, cleaning fees, seasonal pricing" value={moduleForm.description || ""} onChange={(e) => setModuleForm({ ...moduleForm, description: e.target.value })} />
            </div>
          </form>
        </Modal>
      )}

      {noteForm && (
        <Modal
          title="Write a note"
          subtitle="FAQs, policies, recommended tools, lesson notes — anything you want the assistant to know."
          onClose={() => setNoteForm(null)}
          wide
          footer={
            <>
              <button type="button" onClick={() => setNoteForm(null)} className="btn-ghost">Cancel</button>
              <button form="note-form" disabled={noteForm.saving} className="btn-primary">{noteForm.saving ? "Saving…" : "Add to knowledge base"}</button>
            </>
          }
        >
          <form id="note-form" onSubmit={saveNote} className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="note-title">Title</label>
                <input id="note-title" className="field" required placeholder="Refund policy" value={noteForm.title} onChange={(e) => setNoteForm({ ...noteForm, title: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="note-module">Module</label>
                <select id="note-module" value={noteForm.moduleId} onChange={(e) => setNoteForm({ ...noteForm, moduleId: e.target.value })} className="field">
                  <option value="">General (no module)</option>
                  {modules.map((m) => <option key={m.id} value={m.id}>{moduleName(m)}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="label" htmlFor="note-text">Content</label>
              <textarea id="note-text" className="field leading-relaxed" rows={12} required value={noteForm.text} onChange={(e) => setNoteForm({ ...noteForm, text: e.target.value })} />
            </div>
            {noteForm.error && <p className="text-sm text-danger">{noteForm.error}</p>}
          </form>
        </Modal>
      )}

      {editing && (
        <Modal
          title="Edit content"
          subtitle={`${TYPE_LABEL[editing.file_type] || editing.file_type} · ${editing.chunks.length} sections`}
          onClose={() => setEditing(null)}
          wide
          footer={
            <>
              <button onClick={() => setEditing(null)} className="btn-ghost">Cancel</button>
              <button onClick={saveEdit} disabled={editing.saving} className="btn-primary">{editing.saving ? "Saving…" : "Save changes"}</button>
            </>
          }
        >
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor="edit-title">Title</label>
                <input id="edit-title" className="field" value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="edit-module">Module</label>
                <select id="edit-module" value={editing.module_id} onChange={(e) => setEditing({ ...editing, module_id: e.target.value })} className="field">
                  <option value="">General (no module)</option>
                  {modules.map((m) => <option key={m.id} value={m.id}>{moduleName(m)}</option>)}
                </select>
              </div>
            </div>
            {editing.chunks.map((c: any, i: number) => (
              <div key={i} className="rounded-md border border-line bg-bg">
                <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-line">
                  <div className="flex items-center gap-2 text-xs text-muted">
                    <span className="font-medium">Section {i + 1}</span>
                    <input
                      aria-label="Timestamp or page"
                      placeholder="Timestamp / page"
                      value={c.timestamp_info || ""}
                      onChange={(e) => setChunk(i, { timestamp_info: e.target.value })}
                      className="h-6 w-32 rounded border border-line bg-surface px-2 text-xs font-mono text-muted focus:outline-none focus:border-accent"
                    />
                  </div>
                  <button onClick={() => setEditing({ ...editing, chunks: editing.chunks.filter((_: any, j: number) => j !== i) })} className="text-xs text-subtle hover:text-danger">
                    Remove
                  </button>
                </div>
                <textarea
                  aria-label={`Section ${i + 1} text`}
                  rows={4}
                  value={c.content}
                  onChange={(e) => setChunk(i, { content: e.target.value })}
                  className="w-full bg-transparent px-3 py-2 text-sm leading-relaxed text-fg focus:outline-none resize-y"
                />
              </div>
            ))}
            <button onClick={() => setEditing({ ...editing, chunks: [...editing.chunks, { content: "", timestamp_info: "" }] })} className="btn-ghost">
              <Plus className="w-4 h-4" /> Add section
            </button>
          </div>
        </Modal>
      )}
      {driveOpen && (
        <DriveImportModal
          modules={modules}
          defaultModuleId={targetModuleId}
          onClose={() => setDriveOpen(false)}
          onImported={reload}
        />
      )}
    </div>
  );
}
