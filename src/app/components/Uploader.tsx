"use client";

import { useRef, useState } from "react";
import { Upload, X, CheckCircle2, AlertCircle, RotateCw } from "lucide-react";
import { cx, ProgressBar } from "./ui";
import { uploads, uploadSummary, useUploads } from "./uploadStore";

const ACCEPT = ".pdf,.docx,.pptx,.txt,.md,.csv,.html,.png,.jpg,.jpeg,.webp,.gif,.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus,.mp4,.mov,.mkv,.webm,.avi,.mpeg,.m4v";

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

/**
 * Upload drop zone + list. The queue itself lives in uploadStore, so it survives tab switches.
 * `show`: which uploads to list — "all", or one module id ("" = General) so a module only
 * shows its own uploads.
 */
export default function Uploader({ moduleId, targetLabel, show }: { moduleId: string; targetLabel: string; show: "all" | string }) {
  const allItems = useUploads();
  const items = show === "all" ? allItems : allItems.filter((i) => i.moduleId === show);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const add = (files: FileList | File[]) => uploads.add(files, moduleId, targetLabel);
  const { cancel, retry } = uploads;
  const clearFinished = () => uploads.clearFinished(show === "all" ? undefined : show);
  const { busy } = uploadSummary(items);

  const totalBytes = items.reduce((n, i) => n + i.file.size, 0);
  const totalLoaded = items.reduce((n, i) => n + (i.status === "done" ? i.file.size : i.loaded), 0);

  return (
    <div>
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          add(e.dataTransfer.files);
        }}
        className={cx(
          "w-full rounded-md border border-dashed px-4 py-3.5 flex items-center gap-3 text-left transition-colors",
          dragging ? "border-accent bg-accent/5" : "border-line-strong hover:bg-raised/60"
        )}
      >
        <Upload className="w-4 h-4 text-subtle shrink-0" strokeWidth={1.75} />
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] text-fg">
            Drop files or <span className="underline underline-offset-2 decoration-line-strong">browse</span>
            <span className="text-muted"> — adds to {targetLabel}</span>
          </span>
          <span className="block text-xs text-subtle truncate">Video, audio, PDF, Word, PowerPoint, images, text · several GB per file is fine</span>
        </span>
      </button>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          if (e.target.files) add(e.target.files);
          e.target.value = "";
        }}
      />

      {items.length > 0 && (
        <div className="mt-4 rounded-md border border-line">
          <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-line text-xs text-muted">
            <span>
              {busy ? "Uploading" : "Uploads"} · <span className="font-mono">{formatBytes(totalLoaded)}</span> of{" "}
              <span className="font-mono">{formatBytes(totalBytes)}</span>
            </span>
            {items.some((i) => i.status === "done" || i.status === "cancelled") && (
              <button onClick={clearFinished} className="text-subtle hover:text-fg">Clear finished</button>
            )}
          </div>
          <ul className="divide-y divide-line">
            {items.map((it) => {
              const pct = it.file.size ? Math.round((it.loaded / it.file.size) * 100) : 0;
              return (
                <li key={it.key} className="px-3 py-2.5">
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm text-fg truncate">
                          {it.file.name}
                          {show === "all" && <span className="text-xs text-subtle"> → {it.moduleLabel}</span>}
                        </span>
                        <span className="text-xs text-subtle whitespace-nowrap font-mono">
                          {it.status === "uploading" && `${pct}%${it.speed ? ` · ${formatBytes(it.speed)}/s` : ""}`}
                          {it.status === "waiting" && "Waiting"}
                          {it.status === "finishing" && "Finishing…"}
                          {it.status === "done" && formatBytes(it.file.size)}
                          {it.status === "cancelled" && "Cancelled"}
                        </span>
                      </div>
                      {(it.status === "uploading" || it.status === "waiting" || it.status === "finishing") && (
                        <ProgressBar value={it.status === "finishing" ? 100 : pct} className="mt-1.5" />
                      )}
                      {it.status === "done" && (
                        <p className="mt-1 text-xs text-ok flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Uploaded to {it.moduleLabel} — processing shows in the list below
                        </p>
                      )}
                      {it.status === "error" && (
                        <p className="mt-1 text-xs text-danger flex items-start gap-1">
                          <AlertCircle className="w-3.5 h-3.5 mt-px shrink-0" /> {it.error}
                        </p>
                      )}
                    </div>
                    {(it.status === "uploading" || it.status === "waiting") && (
                      <button onClick={() => cancel(it.key)} className="btn-icon" aria-label={`Cancel ${it.file.name}`}>
                        <X className="w-4 h-4" />
                      </button>
                    )}
                    {(it.status === "error" || it.status === "cancelled") && (
                      <button onClick={() => retry(it.key)} className="btn-icon" aria-label={`Retry ${it.file.name}`} title="Retry">
                        <RotateCw className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
