"use client";

import { useEffect, useRef, useState } from "react";
import { FileText, FileVideo, FileAudio, FileImage, Presentation, NotebookPen, File, Upload, Trash2, Plus, Pencil, Loader2, AlertCircle, MoreHorizontal, FolderDown, RotateCw } from "lucide-react";
import { api, jsonBody, moduleName, timeAgo, PageHeader, Badge, Empty, Modal, ModuleSelect, cx } from "./ui";
import DriveImportModal from "./DriveImportModal";

const ACCEPT = ".pdf,.docx,.pptx,.txt,.md,.csv,.html,.png,.jpg,.jpeg,.webp,.gif,.mp3,.wav,.m4a,.ogg,.flac,.aac,.mp4,.mov,.mkv,.webm,.avi,.m4v";

const TYPE_LABEL: Record<string, string> = { mentor_faq: "FAQ", note: "Note", md: "Markdown", docx: "Word", pptx: "Slides", pdf: "PDF", video: "Video", audio: "Audio", image: "Image" };

function TypeIcon({ type }: { type: string }) {
  const p = { className: "w-4 h-4 text-muted", strokeWidth: 1.75 };
  if (type === "video") return <FileVideo {...p} />;
  if (type === "audio") return <FileAudio {...p} />;
  if (type === "image") return <FileImage {...p} />;
  if (type === "pptx") return <Presentation {...p} />;
  if (type === "note" || type === "mentor_faq") return <NotebookPen {...p} />;
  if (type === "pdf" || type === "docx") return <FileText {...p} />;
  return <File {...p} />;
}

export default function KnowledgeTab({ modules, documents, reload }: { modules: any[]; documents: any[]; reload: () => void }) {
  const [uploadModule, setUploadModule] = useState("");
  const [filter, setFilter] = useState("all");
  const [uploads, setUploads] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [moduleForm, setModuleForm] = useState<any>(null);
  const [noteForm, setNoteForm] = useState<any>(null);
  const [driveOpen, setDriveOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Poll while anything is still processing (videos can take a few minutes).
  const processing = documents.some((d) => d.status === "processing");
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(reload, 4000);
    return () => clearInterval(t);
  }, [processing, reload]);

  const uploadFiles = async (files: FileList | File[]) => {
    setError("");
    for (const file of Array.from(files)) {
      setUploads((u) => [...u, file.name]);
      const fd = new FormData();
      fd.append("file", file);
      if (uploadModule) fd.append("moduleId", uploadModule);
      try {
        await api("/api/dashboard/upload", { method: "POST", body: fd });
      } catch (e: any) {
        setError(`${file.name}: ${e.message}`);
      } finally {
        setUploads((u) => u.filter((n) => n !== file.name));
        reload();
      }
    }
  };

  const saveModule = async (e: React.FormEvent) => {
    e.preventDefault();
    await api("/api/dashboard/modules", jsonBody(moduleForm, moduleForm.id ? "PATCH" : "POST"));
    setModuleForm(null);
    reload();
  };

  const deleteModule = async (m: any) => {
    if (!confirm(`Delete "${m.title}"? Its ${m.document_count} file(s) stay in the knowledge base as General.`)) return;
    await api(`/api/dashboard/modules?id=${m.id}`, { method: "DELETE" });
    setModuleForm(null);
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

  const shown = documents.filter((d) => filter === "all" || (filter === "none" ? !d.module_id : d.module_id === filter));

  return (
    <div className="space-y-8">
      <PageHeader
        title="Knowledge base"
        description="Everything the assistant knows. Upload lessons, write notes, and organise them by module so answers can point students to the right place."
        actions={
          <>
            <button onClick={() => setDriveOpen(true)} className="btn-secondary">
              <FolderDown className="w-4 h-4" /> Import from Drive
            </button>
            <button onClick={() => setNoteForm({ title: "", text: "", moduleId: uploadModule })} className="btn-secondary">
              <NotebookPen className="w-4 h-4" /> Write note
            </button>
          </>
        }
      />

      {/* Upload */}
      <section className="card p-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-4">
          <div>
            <h2 className="section-title">Upload content</h2>
            <p className="section-desc">Video and audio are transcribed with timestamps, PDFs keep page numbers, images are read with AI vision.</p>
          </div>
          <div className="md:w-72">
            <label className="label" htmlFor="upload-module">Add uploads to</label>
            <select id="upload-module" value={uploadModule} onChange={(e) => setUploadModule(e.target.value)} className="field">
              <option value="">General (no module)</option>
              {modules.map((m) => <option key={m.id} value={m.id}>{moduleName(m)}</option>)}
            </select>
          </div>
        </div>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); uploadFiles(e.dataTransfer.files); }}
          className={cx(
            "w-full rounded-md border border-dashed px-4 py-8 flex flex-col items-center text-center transition-colors",
            dragging ? "border-accent bg-accent/5" : "border-line-strong hover:border-accent/60 hover:bg-raised/50"
          )}
        >
          {uploads.length ? <Loader2 className="w-5 h-5 text-accent animate-spin" /> : <Upload className="w-5 h-5 text-muted" strokeWidth={1.75} />}
          <span className="mt-2 text-sm text-fg">{uploads.length ? `Uploading ${uploads.join(", ")}` : <>Drop files here or <span className="text-accent">browse</span></>}</span>
          <span className="mt-1 text-xs text-subtle">PDF, Word, PowerPoint, text, images, video (MP4, MOV, WebM), audio (MP3, WAV, M4A)</span>
        </button>
        <input ref={fileRef} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => { if (e.target.files) uploadFiles(e.target.files); e.target.value = ""; }} />
        {error && (
          <div className="mt-3 flex items-start gap-2 text-sm text-danger">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" /> {error}
          </div>
        )}
      </section>

      {/* Modules */}
      <section>
        <div className="flex items-end justify-between gap-3 mb-3">
          <div>
            <h2 className="section-title">Modules</h2>
            <p className="section-desc">The assistant uses these names when referencing lessons.</p>
          </div>
          <button onClick={() => setModuleForm({ title: "", module_number: "", description: "" })} className="btn-ghost">
            <Plus className="w-4 h-4" /> New module
          </button>
        </div>
        {modules.length ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {modules.map((m) => (
              <div key={m.id} className="card p-4 flex flex-col">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm font-medium text-fg">{moduleName(m)}</div>
                  <button onClick={() => setModuleForm({ ...m, module_number: m.module_number ?? "" })} className="btn-icon -mr-2 -mt-1.5" aria-label={`Edit ${m.title}`}>
                    <MoreHorizontal className="w-4 h-4" />
                  </button>
                </div>
                {m.description && <p className="text-xs text-subtle mt-1 line-clamp-2">{m.description}</p>}
                <div className="mt-auto pt-3 text-xs text-muted">
                  <span className="font-mono">{m.document_count}</span> files · <span className="font-mono">{m.chunk_count}</span> sections
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="card"><Empty title="No modules yet">Create one per course module so answers can reference them.</Empty></div>
        )}
      </section>

      {/* Documents */}
      <section className="card overflow-hidden">
        <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line">
          <div>
            <h2 className="section-title">Content</h2>
            <p className="section-desc">
              {documents.length} items
              {documents.some((d) => d.status === "processing" && String(d.source_url || "").startsWith("gdrive:")) && (
                <button onClick={cancelDriveQueue} className="ml-2 text-danger hover:underline">
                  Cancel Drive queue
                </button>
              )}
            </p>
          </div>
          <div className="sm:w-64">
            <ModuleSelect modules={modules} value={filter} onChange={setFilter} allLabel="All modules" />
          </div>
        </div>
        {shown.length ? (
          <ul className="divide-y divide-line">
            {shown.map((d) => (
              <li key={d.id} className="px-5 py-3 flex items-center gap-3 hover:bg-raised/40">
                <div className="w-8 h-8 rounded-md bg-raised border border-line flex items-center justify-center shrink-0">
                  <TypeIcon type={d.file_type} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm text-fg truncate">{d.title}</div>
                  <div className="text-xs text-subtle mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Badge>{TYPE_LABEL[d.file_type] || d.file_type.toUpperCase()}</Badge>
                    {d.module_title && <span className="text-muted">{moduleName({ module_number: d.module_number, title: d.module_title })}</span>}
                    {d.status === "ready" && <span><span className="font-mono">{d.chunk_count}</span> sections</span>}
                    <span>{timeAgo(d.created_at)}</span>
                  </div>
                  {d.status === "processing" && (
                    <div className="text-xs text-accent flex items-center gap-1.5 mt-1"><Loader2 className="w-3 h-3 animate-spin" /> {d.progress || "Processing"}</div>
                  )}
                  {d.status === "error" && (
                    <div className="text-xs text-danger flex items-start gap-1.5 mt-1"><AlertCircle className="w-3 h-3 mt-0.5 shrink-0" /> {d.error}</div>
                  )}
                </div>
                <div className="flex items-center shrink-0">
                  {d.status === "error" && String(d.source_url || "").startsWith("gdrive:") && (
                    <button onClick={() => retryDrive(d)} className="btn-icon hover:!text-accent" aria-label={`Retry ${d.title}`} title="Retry Drive import"><RotateCw className="w-4 h-4" strokeWidth={1.75} /></button>
                  )}
                  {d.status === "ready" && (
                    <button onClick={() => openEdit(d.id)} className="btn-icon" aria-label={`Edit ${d.title}`}><Pencil className="w-4 h-4" strokeWidth={1.75} /></button>
                  )}
                  <button onClick={() => deleteDoc(d)} className="btn-icon hover:!text-danger" aria-label={`Delete ${d.title}`}><Trash2 className="w-4 h-4" strokeWidth={1.75} /></button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="No content here">Upload course materials above, or write a note.</Empty>
        )}
      </section>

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
          defaultModuleId={uploadModule}
          onClose={() => setDriveOpen(false)}
          onImported={reload}
        />
      )}
    </div>
  );
}
