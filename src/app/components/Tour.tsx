"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { X } from "lucide-react";
import type { Tab } from "./Sidebar";

/**
 * Step-by-step walkthrough of the dashboard. Each step can switch tabs and highlight an element
 * marked with data-tour="…". If that element isn't on screen (e.g. the sidebar on a phone),
 * the step shows as a centred card instead.
 */

interface Step {
  tab?: Tab;
  target?: string;
  title: string;
  body: string;
}

const STEPS: Step[] = [
  {
    title: "Welcome to the Mentor Console",
    body: "This is where you run the Discord assistant: add course content, check what students ask, and correct answers. This tour takes about a minute.",
  },
  {
    tab: "overview",
    target: "nav-overview",
    title: "Overview",
    body: "How many questions came in, how confident the bot was, the common topics and the most active members.",
  },
  {
    tab: "knowledge",
    target: "nav-knowledge",
    title: "Knowledge base",
    body: "Everything the bot knows. It only answers from what is uploaded here.",
  },
  {
    tab: "knowledge",
    target: "modules",
    title: "Pick a module first",
    body: "Modules are listed in course order. Click one to see its files. Anything you upload goes into the module you have selected, or into General if none is.",
  },
  {
    tab: "knowledge",
    target: "upload",
    title: "Upload files",
    body: "Drop videos, audio, PDFs, Word, PowerPoint, images or text here. Large videos are fine. You can switch tabs while files upload, and a bar at the top shows progress. Don't close the page until uploads finish.",
  },
  {
    tab: "knowledge",
    target: "note",
    title: "Write a note",
    body: "For things that aren't in the course files: FAQs, policies, links, tools you recommend.",
  },
  {
    tab: "flagged",
    target: "nav-flagged",
    title: "Review queue",
    body: "Questions the bot wasn't sure about, or that a student marked as not helpful. Write the right answer, and it goes to the student and can be saved so the bot gets it right next time.",
  },
  {
    tab: "answers",
    target: "nav-answers",
    title: "Sent answers",
    body: "Every answer that went to students. If one was wrong, edit it here and the message in Discord is updated.",
  },
  {
    tab: "playground",
    target: "nav-playground",
    title: "Test bot",
    body: "Ask questions the way a student would, to check answers after adding content. These don't count in the stats.",
  },
  {
    tab: "settings",
    target: "nav-settings",
    title: "Voice & settings",
    body: "Set how the bot sounds, paste examples of your own replies, and choose how unsure it must be before a question goes to review.",
  },
  {
    tab: "guide",
    target: "nav-guide",
    title: "Admin guide",
    body: "Step-by-step instructions and fixes for common problems. You can restart this tour from there any time.",
  },
];

export const TOUR_DONE_KEY = "mentor-tour-done-v1";

function findTarget(name?: string): HTMLElement | null {
  if (!name) return null;
  const els = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`));
  return (
    els.find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth;
    }) || null
  );
}

const PAD = 6;
const CARD_W = 320;

export default function Tour({ open, onClose, onTab }: { open: boolean; onClose: () => void; onTab: (t: Tab) => void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = STEPS[i];

  const finish = useCallback(() => {
    try {
      localStorage.setItem(TOUR_DONE_KEY, "1");
    } catch {}
    setI(0);
    onClose();
  }, [onClose]);

  // Switch to the step's tab, then find and scroll to its element.
  useEffect(() => {
    if (!open) return;
    if (step.tab) onTab(step.tab);
    setRect(null);
    let el: HTMLElement | null = null;
    const t = setTimeout(() => {
      el = findTarget(step.target);
      if (el) {
        const tall = el.getBoundingClientRect().height > window.innerHeight * 0.6;
        el.scrollIntoView({ block: tall ? "start" : "nearest", behavior: "instant" as ScrollBehavior });
        setRect(el.getBoundingClientRect());
      }
    }, 120);
    const update = () => {
      if (el) setRect(el.getBoundingClientRect());
    };
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, i]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish();
      if (e.key === "ArrowRight") setI((n) => Math.min(STEPS.length - 1, n + 1));
      if (e.key === "ArrowLeft") setI((n) => Math.max(0, n - 1));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, finish]);

  // Card position: beside the element if there's room, otherwise below/above it.
  const [pos, setPos] = useState<React.CSSProperties>({});
  useLayoutEffect(() => {
    if (!rect) return setPos({});
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (vw < 640) return setPos({ left: 12, right: 12, bottom: 12 });
    const cardH = 190;
    if (rect.right + PAD + 16 + CARD_W < vw) {
      return setPos({ left: rect.right + PAD + 16, top: Math.max(12, Math.min(vh - cardH - 12, Math.max(0, rect.top) - 8)), width: CARD_W });
    }
    const left = Math.max(12, Math.min(vw - CARD_W - 12, rect.left));
    if (rect.bottom + PAD + 12 + cardH < vh) return setPos({ left, top: rect.bottom + PAD + 12, width: CARD_W });
    return setPos({ left, top: Math.max(12, rect.top - PAD - 12 - cardH), width: CARD_W });
  }, [rect]);

  if (!open) return null;
  const spot = rect && {
    left: rect.left - PAD,
    top: Math.max(4, rect.top - PAD),
    width: rect.width + PAD * 2,
    height: Math.min(window.innerHeight - 4, rect.bottom + PAD) - Math.max(4, rect.top - PAD),
  };
  const last = i === STEPS.length - 1;

  return (
    <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {/* Dim everything except the highlighted element. */}
      {rect ? (
        <div
          className="absolute rounded-md ring-2 ring-accent/70 pointer-events-none transition-all duration-200"
          style={{
            ...spot,
            boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.62)",
          }}
        />
      ) : (
        <div className="absolute inset-0 bg-black/60" />
      )}
      {/* Blocks clicks on the page while the tour is open. */}
      <div className="absolute inset-0" onClick={(e) => e.stopPropagation()} />

      <div
        className={
          rect
            ? "absolute card shadow-2xl p-4"
            : "absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[min(380px,calc(100vw-24px))] card shadow-2xl p-5"
        }
        style={rect ? pos : undefined}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="tour-title" className="text-sm font-semibold text-fg">
            {step.title}
          </h2>
          <button onClick={finish} className="btn-icon -mr-1.5 -mt-1" aria-label="Close tour">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{step.body}</p>
        <div className="mt-4 flex items-center gap-2">
          <span className="text-2xs font-mono text-subtle mr-auto">
            {i + 1} / {STEPS.length}
          </span>
          {i === 0 ? (
            <button onClick={finish} className="btn-ghost">
              Skip
            </button>
          ) : (
            <button onClick={() => setI(i - 1)} className="btn-ghost">
              Back
            </button>
          )}
          <button onClick={() => (last ? finish() : setI(i + 1))} className="btn-primary" autoFocus>
            {i === 0 ? "Start" : last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
