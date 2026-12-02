"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Upload, X, CheckCircle2, AlertCircle, RotateCw } from "lucide-react";
import { cx, ProgressBar } from "./ui";

const ACCEPT = ".pdf,.docx,.pptx,.txt,.md,.csv,.html,.png,.jpg,.jpeg,.webp,.gif,.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus,.mp4,.mov,.mkv,.webm,.avi,.mpeg,.m4v";
const PARALLEL_FILES = 2;
const CHUNK_RETRIES = 4;

type Status = "waiting" | "uploading" | "finishing" | "done" | "error" | "cancelled";

interface Item {
  key: string;
  file: File;
  moduleId: string;
  loaded: number;
  status: Status;
  error?: string;
  speed?: number; // bytes/sec
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

class Cancelled extends Error {}

async function postJson(body: any) {
  const res = await fetch("/api/dashboard/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (res.status === 401) {
    window.location.href = "/login";
    throw new Error("Signed out");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
  return data;
}

/** One chunk via XHR so we get byte-level progress events (fetch has none for uploads). */
function sendChunk(url: string, blob: Blob, onProgress: (sent: number) => void, register: (x: XMLHttpRequest) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    register(xhr);
    xhr.open("PUT", url);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let msg = `HTTP ${xhr.status}`;
      try {
        msg = JSON.parse(xhr.responseText).error || msg;
      } catch {}
      const err: any = new Error(msg);
      err.fatal = xhr.status === 400 || xhr.status === 401 || xhr.status === 413;
      reject(err);
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.onabort = () => reject(new Cancelled("Cancelled"));
    xhr.send(blob);
  });
}

export default function Uploader({ moduleId, onUploaded }: { moduleId: string; onUploaded: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const xhrs = useRef(new Map<string, XMLHttpRequest>());
  const cancelled = useRef(new Set<string>());
  const running = useRef(new Set<string>());

  const patch = useCallback((key: string, p: Partial<Item>) => {
    setItems((list) => list.map((it) => (it.key === key ? { ...it, ...p } : it)));
  }, []);

  const uploadOne = useCallback(
    async (item: Item) => {
      const { key, file } = item;
      let uploadId = "";
      try {
        patch(key, { status: "uploading", loaded: 0, error: undefined });
        const init = await postJson({ action: "init", fileName: file.name, size: file.size, moduleId: item.moduleId || null });
        uploadId = init.uploadId;
        const chunkSize: number = init.chunkSize;
        const total = Math.ceil(file.size / chunkSize);
        let done = 0;
        const started = performance.now();

        for (let i = 0; i < total; i++) {
          const blob = file.slice(i * chunkSize, Math.min(file.size, (i + 1) * chunkSize));
          for (let attempt = 0; ; attempt++) {
            if (cancelled.current.has(key)) throw new Cancelled("Cancelled");
            try {
              await sendChunk(
                `/api/dashboard/upload?uploadId=${uploadId}&index=${i}`,
                blob,
                (sent) => {
                  const loaded = done + sent;
                  const secs = (performance.now() - started) / 1000;
                  patch(key, { loaded, speed: secs > 0.5 ? loaded / secs : undefined });
                },
                (x) => xhrs.current.set(key, x)
              );
              break;
            } catch (err: any) {
              if (err instanceof Cancelled || err.fatal || attempt >= CHUNK_RETRIES) throw err;
              await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt)); // 1s, 2s, 4s, 8s
            }
          }
          done += blob.size;
          patch(key, { loaded: done });
        }

        patch(key, { status: "finishing", loaded: file.size });
        await postJson({ action: "complete", uploadId });
        patch(key, { status: "done" });
        onUploaded();
      } catch (err: any) {
        if (uploadId) void postJson({ action: "abort", uploadId }).catch(() => {});
        if (err instanceof Cancelled || cancelled.current.has(key)) patch(key, { status: "cancelled" });
        else patch(key, { status: "error", error: err.message });
      } finally {
        xhrs.current.delete(key);
      }
    },
    [patch, onUploaded]
  );

  // Scheduler: keep up to PARALLEL_FILES uploads running; the rest wait their turn.
  useEffect(() => {
    const active = items.filter((i) => i.status === "uploading" || i.status === "finishing").length;
    const slots = PARALLEL_FILES - active;
    if (slots <= 0) return;
    items
      .filter((i) => i.status === "waiting" && !running.current.has(i.key))
      .slice(0, slots)
      .forEach((i) => {
        running.current.add(i.key);
        patch(i.key, { status: "uploading" });
        void uploadOne(i).finally(() => running.current.delete(i.key));
      });
  }, [items, patch, uploadOne]);

  // Warn before closing the tab mid-upload.
  const busy = items.some((i) => i.status === "waiting" || i.status === "uploading" || i.status === "finishing");
  useEffect(() => {
    if (!busy) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [busy]);

  const add = (files: FileList | File[]) => {
    const next = Array.from(files).map((file) => ({
      key: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`,
      file,
      moduleId,
      loaded: 0,
      status: "waiting" as Status,
    }));
    setItems((list) => [...list, ...next]);
  };

  const cancel = (key: string) => {
    cancelled.current.add(key);
    xhrs.current.get(key)?.abort();
    setItems((list) => list.map((it) => (it.key === key && it.status === "waiting" ? { ...it, status: "cancelled" } : it)));
  };

  const retry = (key: string) => {
    cancelled.current.delete(key);
    patch(key, { status: "waiting", loaded: 0, error: undefined });
  };

  const clearFinished = () => setItems((list) => list.filter((i) => !["done", "cancelled"].includes(i.status)));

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
          "w-full rounded-md border border-dashed px-4 py-8 flex flex-col items-center text-center transition-colors",
          dragging ? "border-accent bg-accent/5" : "border-line-strong hover:border-accent/60 hover:bg-raised/50"
        )}
      >
        <Upload className="w-5 h-5 text-muted" strokeWidth={1.75} />
        <span className="mt-2 text-sm text-fg">
          Drop files here or <span className="text-accent">browse</span>
        </span>
        <span className="mt-1 text-xs text-subtle">Multiple files and large videos (GBs) supported. PDF, Word, PowerPoint, text, images, video, audio.</span>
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
                        <span className="text-sm text-fg truncate">{it.file.name}</span>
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
                          <CheckCircle2 className="w-3.5 h-3.5" /> Uploaded — processing shows in the content list below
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
