"use client";

import { useEffect } from "react";
import { LayoutDashboard, Library, Inbox, MessageSquareText, SlidersHorizontal, LogOut, RefreshCw, X, Upload } from "lucide-react";
import { cx, ProgressBar } from "./ui";
import { uploadSummary, useUploads } from "./uploadStore";
import { formatBytes } from "./Uploader";

export type Tab = "overview" | "knowledge" | "flagged" | "playground" | "settings";

export const NAV: Array<{ group: string; items: Array<{ id: Tab; label: string; icon: any }> }> = [
  {
    group: "Workspace",
    items: [
      { id: "overview", label: "Overview", icon: LayoutDashboard },
      { id: "flagged", label: "Review queue", icon: Inbox },
      { id: "knowledge", label: "Knowledge base", icon: Library },
    ],
  },
  {
    group: "Bot",
    items: [
      { id: "playground", label: "Test bot", icon: MessageSquareText },
      { id: "settings", label: "Voice & settings", icon: SlidersHorizontal },
    ],
  },
];

interface Props {
  tab: Tab;
  onSelect: (t: Tab) => void;
  pending: number;
  open: boolean;
  onClose: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  onLogout: () => void;
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="w-7 h-7 rounded-md bg-accent/15 border border-accent/30 flex items-center justify-center">
        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 text-accent" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M2.5 7.2 8 2.5l5.5 4.7V13a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5Z" />
          <path d="M6.2 13.5V9.6h3.6v3.9" />
        </svg>
      </div>
      <div className="leading-tight">
        <div className="text-sm font-semibold text-fg">Mentor Console</div>
        <div className="text-2xs text-subtle">Discord assistant</div>
      </div>
    </div>
  );
}

/** Shows uploads in progress from any tab; click to jump to the upload list. */
function UploadStatus({ tab, onSelect }: { tab: Tab; onSelect: (t: Tab) => void }) {
  const items = useUploads();
  const s = uploadSummary(items);
  if (!s.busy) return null;
  return (
    <button
      onClick={() => onSelect("knowledge")}
      disabled={tab === "knowledge"}
      className="w-full text-left mx-0 mb-2 rounded-md border border-line bg-raised/60 px-2.5 py-2 enabled:hover:border-line-strong"
      title={tab === "knowledge" ? undefined : "Show uploads"}
    >
      <div className="flex items-center gap-2 text-xs text-fg">
        <Upload className="w-3.5 h-3.5 text-accent shrink-0" strokeWidth={1.75} />
        <span className="flex-1">
          Uploading {s.activeCount} file{s.activeCount === 1 ? "" : "s"}
        </span>
        <span className="font-mono text-subtle">{s.activePercent}%</span>
      </div>
      <ProgressBar value={s.activePercent} className="mt-1.5" />
      <div className="mt-1 text-2xs text-subtle font-mono">
        {formatBytes(s.activeLoaded)} of {formatBytes(s.activeBytes)}
      </div>
    </button>
  );
}

function NavContent({ tab, onSelect, pending, onRefresh, refreshing, onLogout }: Omit<Props, "open" | "onClose">) {
  return (
    <div className="flex flex-col h-full">
      <nav className="flex-1 px-3 py-4 space-y-6 overflow-y-auto" aria-label="Main">
        {NAV.map((g) => (
          <div key={g.group}>
            <div className="px-2 mb-1.5 text-2xs font-medium uppercase tracking-wider text-subtle">{g.group}</div>
            <ul className="space-y-0.5">
              {g.items.map(({ id, label, icon: Icon }) => {
                const active = tab === id;
                return (
                  <li key={id}>
                    <button
                      onClick={() => onSelect(id)}
                      aria-current={active ? "page" : undefined}
                      className={cx(
                        "w-full flex items-center gap-2.5 h-9 px-2 rounded-md text-sm transition-colors",
                        active ? "bg-hover text-fg font-medium" : "text-muted hover:text-fg hover:bg-raised"
                      )}
                    >
                      <Icon className={cx("w-4 h-4 shrink-0", active ? "text-accent" : "text-subtle")} strokeWidth={1.75} />
                      <span className="flex-1 text-left">{label}</span>
                      {id === "flagged" && pending > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded bg-warn/15 text-warn text-2xs font-mono font-medium flex items-center justify-center">{pending}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="p-3 border-t border-line space-y-0.5">
        <UploadStatus tab={tab} onSelect={onSelect} />
        <button onClick={onRefresh} className="w-full flex items-center gap-2.5 h-9 px-2 rounded-md text-sm text-muted hover:text-fg hover:bg-raised">
          <RefreshCw className={cx("w-4 h-4 text-subtle", refreshing && "animate-spin")} strokeWidth={1.75} /> Refresh data
        </button>
        <button onClick={onLogout} className="w-full flex items-center gap-2.5 h-9 px-2 rounded-md text-sm text-muted hover:text-fg hover:bg-raised">
          <LogOut className="w-4 h-4 text-subtle" strokeWidth={1.75} /> Sign out
        </button>
      </div>
    </div>
  );
}

export default function Sidebar(props: Props) {
  const { open, onClose } = props;

  // Drawer: close on Escape, lock page scroll while open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  return (
    <>
      {/* Desktop: fixed sidebar */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 w-60 flex-col bg-surface border-r border-line z-30">
        <div className="h-14 px-5 flex items-center border-b border-line">
          <Brand />
        </div>
        <NavContent {...props} />
      </aside>

      {/* Mobile: slide-in drawer */}
      <div className={cx("lg:hidden fixed inset-0 z-50", open ? "pointer-events-auto" : "pointer-events-none")} aria-hidden={!open}>
        <div className={cx("absolute inset-0 bg-black/60 transition-opacity duration-200", open ? "opacity-100" : "opacity-0")} onClick={onClose} />
        <aside
          id="mobile-nav"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
          className={cx(
            "absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-surface border-r border-line flex flex-col shadow-2xl transition-transform duration-200 ease-out",
            open ? "translate-x-0" : "-translate-x-full"
          )}
        >
          <div className="h-14 px-4 flex items-center justify-between border-b border-line">
            <Brand />
            <button onClick={onClose} className="btn-icon" aria-label="Close menu">
              <X className="w-4 h-4" />
            </button>
          </div>
          <NavContent {...props} />
        </aside>
      </div>
    </>
  );
}
