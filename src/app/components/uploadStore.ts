"use client";

/**
 * Upload queue that lives outside React components, so uploads keep running and stay visible
 * when you switch dashboard tabs (the Knowledge tab unmounts when you leave it).
 * Components read it with useUploads(); only a full page reload/close ends the uploads.
 */
import { useSyncExternalStore } from "react";

const PARALLEL_FILES = 2;
const CHUNK_RETRIES = 4;
const DONE_LINGER_MS = 8000;

export type UploadStatus = "waiting" | "uploading" | "finishing" | "done" | "error" | "cancelled";

export interface UploadItem {
  key: string;
  file: File;
  moduleId: string; // "" = General (no module)
  moduleLabel: string; // e.g. "Module 5", shown in the status bar and "All content"
  loaded: number;
  status: UploadStatus;
  error?: string;
  speed?: number; // bytes/sec
}

class Cancelled extends Error {}

let items: UploadItem[] = [];
const listeners = new Set<() => void>();
const uploadedListeners = new Set<() => void>();
const xhrs = new Map<string, XMLHttpRequest>();
const cancelled = new Set<string>();
const running = new Set<string>();

const isActive = (s: UploadStatus) => s === "waiting" || s === "uploading" || s === "finishing";

function emit() {
  listeners.forEach((l) => l());
}

function patch(key: string, p: Partial<UploadItem>) {
  items = items.map((it) => (it.key === key ? { ...it, ...p } : it));
  emit();
  if (p.status) schedule();
}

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
function sendChunk(key: string, url: string, blob: Blob, onProgress: (sent: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhrs.set(key, xhr);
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

async function uploadOne(item: UploadItem) {
  const { key, file } = item;
  let uploadId = "";
  try {
    patch(key, { status: "uploading", loaded: 0, error: undefined, speed: undefined });
    const init = await postJson({ action: "init", fileName: file.name, size: file.size, moduleId: item.moduleId || null });
    uploadId = init.uploadId;
    const chunkSize: number = init.chunkSize;
    const total = Math.ceil(file.size / chunkSize);
    let done = 0;
    const started = performance.now();

    for (let i = 0; i < total; i++) {
      const blob = file.slice(i * chunkSize, Math.min(file.size, (i + 1) * chunkSize));
      for (let attempt = 0; ; attempt++) {
        if (cancelled.has(key)) throw new Cancelled("Cancelled");
        try {
          await sendChunk(key, `/api/dashboard/upload?uploadId=${uploadId}&index=${i}`, blob, (sent) => {
            const loaded = done + sent;
            const secs = (performance.now() - started) / 1000;
            patch(key, { loaded, speed: secs > 0.5 ? loaded / secs : undefined });
          });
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
    uploadedListeners.forEach((l) => l());
    // The file now shows in the content list (processing → ready), so the finished upload row
    // only lingers briefly instead of piling up.
    setTimeout(() => {
      items = items.filter((i) => !(i.key === key && i.status === "done"));
      emit();
    }, DONE_LINGER_MS);
  } catch (err: any) {
    if (uploadId) void postJson({ action: "abort", uploadId }).catch(() => {});
    if (err instanceof Cancelled || cancelled.has(key)) patch(key, { status: "cancelled" });
    else patch(key, { status: "error", error: err.message });
  } finally {
    xhrs.delete(key);
  }
}

/** Keep up to PARALLEL_FILES uploads running; the rest wait their turn. */
function schedule() {
  // uploadOne() calls patch() → schedule() synchronously, so this can re-enter itself:
  // check `running` for every item instead of picking a batch up front, or a file starts twice.
  for (const i of items) {
    if (running.size >= PARALLEL_FILES) break;
    if (i.status !== "waiting" || running.has(i.key)) continue;
    running.add(i.key);
    void uploadOne(i).finally(() => {
      running.delete(i.key);
      schedule();
    });
  }
}

export const uploads = {
  add(files: FileList | File[], moduleId: string, moduleLabel: string) {
    const next = Array.from(files).map((file) => ({
      key: `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`,
      file,
      moduleId,
      moduleLabel,
      loaded: 0,
      status: "waiting" as UploadStatus,
    }));
    if (!next.length) return;
    items = [...items, ...next];
    emit();
    schedule();
  },
  cancel(key: string) {
    cancelled.add(key);
    xhrs.get(key)?.abort();
    const it = items.find((i) => i.key === key);
    if (it?.status === "waiting") patch(key, { status: "cancelled" });
  },
  retry(key: string) {
    cancelled.delete(key);
    patch(key, { status: "waiting", loaded: 0, error: undefined, speed: undefined });
  },
  /** Clear finished/cancelled rows; only those of one module when moduleId is given. */
  clearFinished(moduleId?: string) {
    items = items.filter((i) => !(["done", "cancelled"].includes(i.status) && (moduleId === undefined || i.moduleId === moduleId)));
    emit();
  },
  /** Called after each file finishes uploading (e.g. to refresh the documents list). */
  onUploaded(fn: () => void) {
    uploadedListeners.add(fn);
    return () => {
      uploadedListeners.delete(fn);
    };
  },
};

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

const EMPTY: UploadItem[] = [];

export function useUploads() {
  return useSyncExternalStore(subscribe, () => items, () => EMPTY);
}

export function uploadSummary(list: UploadItem[]) {
  const active = list.filter((i) => isActive(i.status));
  const activeModules = Array.from(new Set(active.map((i) => i.moduleLabel)));
  const totalBytes = list.reduce((n, i) => n + i.file.size, 0);
  const totalLoaded = list.reduce((n, i) => n + (i.status === "done" ? i.file.size : i.loaded), 0);
  const activeBytes = active.reduce((n, i) => n + i.file.size, 0);
  const activeLoaded = active.reduce((n, i) => n + i.loaded, 0);
  return {
    busy: active.length > 0,
    /** Module names receiving uploads right now, e.g. ["Module 5"]. */
    activeModules,
    /** The single module id all active uploads go to, or null if mixed/none. */
    activeModuleId: active.length && active.every((i) => i.moduleId === active[0].moduleId) ? active[0].moduleId : null,
    activeCount: active.length,
    totalBytes,
    totalLoaded,
    activeBytes,
    activeLoaded,
    activePercent: activeBytes ? Math.round((activeLoaded / activeBytes) * 100) : 0,
  };
}

// Warn before closing/reloading the page mid-upload (switching dashboard tabs is fine).
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", (e) => {
    if (!items.some((i) => isActive(i.status))) return;
    e.preventDefault();
    e.returnValue = "";
  });
}
