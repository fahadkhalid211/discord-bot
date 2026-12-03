"use client";

import React, { useEffect, useState } from "react";
import { X } from "lucide-react";

export async function api<T = any>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (res.status === 401) {
    window.location.href = "/login";
    throw new Error("Unauthorized");
  }
  // A reply cut off mid-way (server restart, dropped connection) must be an error, not `{}`:
  // returning `{}` here once crashed the page with "documents.some is not a function".
  let data: any;
  try {
    data = await res.json();
  } catch {
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    throw new Error("The server's reply was cut off — it may be restarting. Try again in a moment.");
  }
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export const jsonBody = (body: any, method = "POST"): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function cx(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(" ");
}

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 mb-6 border-b border-line">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-tight text-fg">{title}</h1>
        {description && <p className="text-[13px] text-subtle mt-0.5">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

/** One row of key numbers separated by hairlines (2×2 on small screens). */
export function StatStrip({ items }: { items: Array<{ label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: "warn" }> }) {
  return (
    <dl className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-line border border-line rounded-md overflow-hidden">
      {items.map((s) => (
        <div key={s.label} className="bg-surface px-4 py-3.5">
          <dt className="text-xs text-subtle">{s.label}</dt>
          <dd className={cx("mt-1 text-xl font-semibold font-mono tabular-nums tracking-tight", s.tone === "warn" ? "text-warn" : "text-fg")}>{s.value}</dd>
          {s.hint && <dd className="text-xs text-subtle mt-0.5 truncate">{s.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}

type BadgeTone = "neutral" | "ok" | "warn" | "danger" | "accent";
const badgeTones: Record<BadgeTone, string> = {
  neutral: "bg-raised text-muted border-line",
  ok: "bg-ok/10 text-ok border-ok/25",
  warn: "bg-warn/10 text-warn border-warn/25",
  danger: "bg-danger/10 text-danger border-danger/25",
  accent: "bg-accent/10 text-accent border-accent/25",
};

export function Badge({ tone = "neutral", children, className }: { tone?: BadgeTone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 h-5 px-1.5 rounded border text-2xs whitespace-nowrap", badgeTones[tone], className)}>
      {children}
    </span>
  );
}

/** Status dot + confidence, e.g. "● 92%". Amber when the question went to the review queue. */
export function ConfidenceBadge({ score, flagged }: { score: number; flagged: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap text-muted"
      title={flagged ? "Sent to your review queue" : "Answered without review"}
    >
      <span className={cx("w-1.5 h-1.5 rounded-full", flagged ? "bg-warn" : "bg-ok")} aria-hidden />
      <span className="font-mono tabular-nums">{Math.round(score * 100)}%</span>
      <span className="sr-only">{flagged ? "flagged for review" : "answered"}</span>
    </span>
  );
}

export function Empty({ title, children }: { title?: string; children?: React.ReactNode }) {
  return (
    <div className="py-10 px-4 text-center">
      {title && <div className="text-sm font-medium text-fg">{title}</div>}
      {children && <div className="text-xs text-subtle mt-1 max-w-sm mx-auto">{children}</div>}
    </div>
  );
}

export function Modal({ title, subtitle, onClose, children, footer, wide }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div role="dialog" aria-modal="true" className={cx("relative w-full bg-surface border border-line rounded-t-xl sm:rounded-lg shadow-2xl max-h-[92vh] flex flex-col", wide ? "sm:max-w-3xl" : "sm:max-w-xl")}>
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-line">
          <div>
            <h2 className="text-sm font-semibold">{title}</h2>
            {subtitle && <p className="text-xs text-subtle mt-0.5">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="btn-icon -mr-1.5 -mt-1" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-y-auto flex-1">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-line flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

/** Single-series daily bar chart with per-bar hover tooltip. */
export function DailyChart({ data }: { data: Array<{ day: string; questions: number; flagged: number }> }) {
  const [hover, setHover] = useState<number | null>(null);
  const [W, setW] = useState(720);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  // Draw at the container's real pixel width so text and bars stay crisp at any screen size.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setW(Math.max(280, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const max = Math.max(1, ...data.map((d) => d.questions));
  const H = 180;
  const pad = { l: 30, r: 6, t: 10, b: 24 };
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const slot = innerW / data.length;
  const barW = Math.max(2, slot - 2);
  const ticks = Array.from(new Set([0, Math.round(max / 2), max]));
  const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(d + "T00:00:00").toLocaleDateString(undefined, o);

  return (
    <div className="relative" ref={wrapRef}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block w-full" role="img" aria-label="Questions per day">
        {ticks.map((t) => {
          const y = pad.t + innerH - (t / max) * innerH;
          return (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y} y2={y} stroke="rgb(var(--line))" strokeWidth={1} />
              <text x={pad.l - 8} y={y + 3.5} textAnchor="end" fontSize={10} fill="rgb(var(--subtle))" fontFamily="var(--font-mono)">{t}</text>
            </g>
          );
        })}
        {data.map((d, i) => {
          const h = (d.questions / max) * innerH;
          const x = pad.l + i * slot + 1;
          const y = pad.t + innerH - h;
          const r = Math.min(3, barW / 2, h);
          return (
            <g key={d.day} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <rect x={pad.l + i * slot} y={pad.t} width={slot} height={innerH} fill="transparent" />
              {h > 0 && (
                <path
                  d={`M${x},${pad.t + innerH} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${pad.t + innerH} Z`}
                  fill={hover === i ? "rgb(var(--fg))" : "rgb(var(--muted) / 0.55)"}
                />
              )}
            </g>
          );
        })}
        {[0, Math.floor((data.length - 1) / 2), data.length - 1].map((i) =>
          data[i] ? (
            <text key={i} x={pad.l + i * slot + slot / 2} y={H - 6} textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"} fontSize={10} fill="rgb(var(--subtle))">
              {fmt(data[i].day, { month: "short", day: "numeric" })}
            </text>
          ) : null
        )}
      </svg>
      {hover !== null && data[hover] && (
        <div
          className="absolute top-0 pointer-events-none bg-raised border border-line-strong rounded-md px-2.5 py-1.5 text-xs shadow-xl"
          style={{ left: `${Math.min(88, Math.max(8, ((pad.l + hover * slot + slot / 2) / W) * 100))}%`, transform: "translateX(-50%)" }}
        >
          <div className="text-subtle">{fmt(data[hover].day, { weekday: "short", month: "short", day: "numeric" })}</div>
          <div className="text-fg font-medium"><span className="font-mono">{data[hover].questions}</span> questions</div>
          {data[hover].flagged > 0 && <div className="text-muted"><span className="font-mono">{data[hover].flagged}</span> flagged</div>}
        </div>
      )}
    </div>
  );
}

/** Thin progress bar. value: 0-100, or null for an indeterminate (unknown length) bar. */
export function ProgressBar({ value, className }: { value: number | null; className?: string }) {
  return (
    <div
      className={cx("h-1.5 rounded-full bg-raised overflow-hidden", className)}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value ?? undefined}
    >
      {value === null ? (
        <div className="h-full w-1/3 rounded-full bg-accent/70 animate-[indeterminate_1.4s_ease-in-out_infinite]" />
      ) : (
        <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${value <= 0 ? 0 : Math.max(2, Math.min(100, value))}%` }} />
      )}
    </div>
  );
}

/**
 * Turn a processing message into a percentage:
 * "Downloading from Drive (42%)", "Transcribing part 2 of 5", "Indexing for smart search (12/30)".
 */
export function progressPercent(progress: string | null | undefined): number | null {
  if (!progress) return null;
  const pct = progress.match(/(\d{1,3})\s*%/);
  if (pct) return Math.min(100, Number(pct[1]));
  const frac = progress.match(/(\d+)\s*(?:of|\/)\s*(\d+)/i);
  if (frac && Number(frac[2]) > 0) return Math.round((Number(frac[1]) / Number(frac[2])) * 100);
  return null;
}

export function timeAgo(dateStr: string) {
  const d = new Date(dateStr.includes("T") || dateStr.endsWith("Z") ? dateStr : dateStr.replace(" ", "T") + "Z");
  const s = (Date.now() - d.getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function moduleName(m: { module_number?: any; title: string }) {
  return m.module_number !== null && m.module_number !== undefined && m.module_number !== "" && !/^module\s*\d+/i.test(m.title)
    ? `Module ${m.module_number}: ${m.title}`
    : m.title;
}

export function ModuleSelect({ modules, value, onChange, allLabel }: { modules: any[]; value: string; onChange: (v: string) => void; allLabel?: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="field">
      {allLabel && <option value="all">{allLabel}</option>}
      {allLabel ? <option value="none">General (no module)</option> : <option value="">General (no module)</option>}
      {modules.map((m) => (
        <option key={m.id} value={m.id}>{moduleName(m)}</option>
      ))}
    </select>
  );
}
