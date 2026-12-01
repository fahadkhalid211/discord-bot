"use client";

import { useState } from "react";
import { AlertCircle, ChevronDown, ChevronRight, Folder, Loader2, Search } from "lucide-react";
import { api, jsonBody, moduleName, Badge, Modal } from "./ui";

function formatBytes(bytes: number): string {
  if (!bytes) return "";
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GB`;
  if (bytes >= 1048576) return `${Math.round(bytes / 1048576)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function DriveImportModal({
  modules,
  defaultModuleId,
  onClose,
  onImported,
}: {
  modules: any[];
  defaultModuleId: string;
  onClose: () => void;
  onImported: () => void;
}) {
  const [url, setUrl] = useState("");
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [scan, setScan] = useState<any>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [autoCreateModules, setAutoCreateModules] = useState(true);
  const [targetModuleId, setTargetModuleId] = useState(defaultModuleId);

  const pickFiles = (folders: any[], predicate: (folder: any, file: any) => boolean) => {
    const next = new Set<string>();
    for (const folder of folders) {
      for (const file of folder.files) {
        if (file.supported && !file.alreadyImported && predicate(folder, file)) {
          next.add(file.id);
        }
      }
    }
    setSelected(next);
  };

  const handleScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setError("");
    setScanning(true);
    try {
      const res = await api("/api/dashboard/gdrive", jsonBody({ action: "scan", url }));
      setScan(res);
      const hasDone = res.folders.some((f: any) => f.isDone);
      // Pre-select final "done" folders if present; otherwise all new supported files
      pickFiles(res.folders, (folder) => (hasDone ? folder.isDone : true));
      setAutoCreateModules(res.folders.length > 1);
      if (res.folders.length <= 3) {
        setExpanded(new Set(res.folders.map((f: any) => f.id)));
      } else {
        setExpanded(new Set());
      }
    } catch (err: any) {
      setError(err.message);
      setScan(null);
    } finally {
      setScanning(false);
    }
  };

  const toggleFolder = (folder: any) => {
    const eligible = folder.files.filter((f: any) => f.supported && !f.alreadyImported);
    if (!eligible.length) return;
    const allPicked = eligible.every((f: any) => selected.has(f.id));
    const next = new Set(selected);
    for (const f of eligible) {
      if (allPicked) next.delete(f.id);
      else next.add(f.id);
    }
    setSelected(next);
  };

  const toggleFile = (fileId: string) => {
    const next = new Set(selected);
    if (next.has(fileId)) next.delete(fileId);
    else next.add(fileId);
    setSelected(next);
  };

  const toggleExpand = (folderId: string) => {
    const next = new Set(expanded);
    if (next.has(folderId)) next.delete(folderId);
    else next.add(folderId);
    setExpanded(next);
  };

  const selectedItems = scan
    ? scan.folders.flatMap((f: any) => f.files).filter((f: any) => selected.has(f.id))
    : [];
  const selectedBytes = selectedItems.reduce((s: number, f: any) => s + (f.sizeBytes || 0), 0);
  const hasDoneFolders = !!scan?.folders?.some((f: any) => f.isDone);

  const handleImport = async () => {
    if (!selectedItems.length) return;
    setError("");
    setImporting(true);
    try {
      await api(
        "/api/dashboard/gdrive",
        jsonBody({
          action: "import",
          items: selectedItems,
          autoCreateModules,
          moduleId: autoCreateModules ? null : targetModuleId || null,
        })
      );
      onImported();
      onClose();
    } catch (err: any) {
      setError(err.message);
      setImporting(false);
    }
  };

  return (
    <Modal
      title="Import from Google Drive"
      subtitle="Paste a public folder or file link (Anyone with the link can view). Videos are streamed for audio extraction without storing large files."
      onClose={onClose}
      wide
      footer={
        <>
          <div className="mr-auto text-xs text-muted flex items-center">
            {scan && (
              <span>
                <span className="font-mono text-fg">{selectedItems.length}</span> selected
                {selectedBytes > 0 ? ` (${formatBytes(selectedBytes)})` : ""}
              </span>
            )}
          </div>
          <button type="button" onClick={onClose} className="btn-ghost">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={!selectedItems.length || importing}
            className="btn-primary"
          >
            {importing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Queueing…
              </>
            ) : (
              `Import ${selectedItems.length || ""} file${selectedItems.length === 1 ? "" : "s"}`
            )}
          </button>
        </>
      }
    >
      <div className="p-5 space-y-4">
        <form onSubmit={handleScan} className="flex gap-2">
          <input
            className="field flex-1"
            placeholder="https://drive.google.com/drive/folders/..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            required
          />
          <button type="submit" disabled={scanning} className="btn-secondary shrink-0">
            {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            {scanning ? "Scanning…" : "Scan link"}
          </button>
        </form>

        {error && (
          <div className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 p-3 text-xs text-danger">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {scan && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-bg px-3 py-2.5 text-xs">
              <div>
                <span className="font-medium text-fg">{scan.rootTitle}</span>
                <span className="text-subtle ml-2">
                  {scan.supportedFiles} supported files · {formatBytes(scan.totalBytes)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {hasDoneFolders && (
                  <button
                    type="button"
                    onClick={() => pickFiles(scan.folders, (folder) => folder.isDone)}
                    className="text-accent hover:underline"
                  >
                    Final (&ldquo;done&rdquo;) only
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => pickFiles(scan.folders, () => true)}
                  className="text-muted hover:text-fg"
                >
                  Select all
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(new Set())}
                  className="text-subtle hover:text-fg"
                >
                  Clear
                </button>
              </div>
            </div>

            {/* Module assignment */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <label className="flex items-center gap-2 text-fg cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCreateModules}
                  onChange={(e) => setAutoCreateModules(e.target.checked)}
                />
                Auto-create &amp; match modules from folder names
              </label>
              {!autoCreateModules && (
                <select
                  value={targetModuleId}
                  onChange={(e) => setTargetModuleId(e.target.value)}
                  className="field sm:w-64"
                >
                  <option value="">General (no module)</option>
                  {modules.map((m) => (
                    <option key={m.id} value={m.id}>
                      {moduleName(m)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Folder & File tree */}
            <div className="border border-line rounded-md divide-y divide-line max-h-80 overflow-y-auto bg-bg">
              {scan.folders.map((folder: any) => {
                const eligible = folder.files.filter((f: any) => f.supported && !f.alreadyImported);
                const pickedCount = eligible.filter((f: any) => selected.has(f.id)).length;
                const allPicked = eligible.length > 0 && pickedCount === eligible.length;
                const isOpen = expanded.has(folder.id);
                const folderBytes = folder.files.reduce((s: number, f: any) => s + (f.sizeBytes || 0), 0);

                return (
                  <div key={folder.id}>
                    <div className="px-3 py-2 flex items-center gap-2 hover:bg-raised/40">
                      <input
                        type="checkbox"
                        checked={allPicked}
                        disabled={!eligible.length}
                        onChange={() => toggleFolder(folder)}
                        aria-label={`Select ${folder.name}`}
                      />
                      <button
                        type="button"
                        onClick={() => toggleExpand(folder.id)}
                        className="flex items-center gap-2 flex-1 min-w-0 text-left"
                      >
                        {isOpen ? (
                          <ChevronDown className="w-3.5 h-3.5 text-subtle shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-subtle shrink-0" />
                        )}
                        <Folder className="w-3.5 h-3.5 text-muted shrink-0" />
                        <span className="text-xs font-medium text-fg truncate">{folder.name}</span>
                        {folder.isDone && <Badge tone="ok">final</Badge>}
                      </button>
                      <span className="text-2xs text-subtle font-mono shrink-0">
                        {pickedCount}/{folder.files.length} · {formatBytes(folderBytes)}
                      </span>
                    </div>

                    {isOpen && (
                      <div className="bg-surface/60 border-t border-line divide-y divide-line/60">
                        {folder.files.map((file: any) => (
                          <label
                            key={file.id}
                            className="pl-9 pr-3 py-1.5 flex items-center gap-2.5 text-xs hover:bg-raised/30 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={selected.has(file.id)}
                              disabled={!file.supported || file.alreadyImported}
                              onChange={() => toggleFile(file.id)}
                            />
                            <span className="flex-1 truncate text-fg">{file.fileName}</span>
                            <Badge>{file.fileType.toUpperCase()}</Badge>
                            {file.alreadyImported && <Badge tone="accent">Imported</Badge>}
                            <span className="text-2xs text-subtle font-mono w-16 text-right">
                              {formatBytes(file.sizeBytes)}
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {selectedItems.length > 15 && (
              <p className="text-2xs text-muted">
                Tip: Groq&apos;s free Whisper tier caps hourly audio length — importing 2–4 modules at a time works smoothly, or queue more and use Retry if any pause on rate limits.
              </p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
