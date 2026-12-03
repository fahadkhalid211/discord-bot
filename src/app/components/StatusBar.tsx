"use client";

import { Loader2, ChevronRight } from "lucide-react";
import { moduleName, ProgressBar } from "./ui";
import { uploadSummary, useUploads } from "./uploadStore";

/** Group labels: "Module 5" or "Module 5, Module 6" or "3 modules". */
function where(labels: string[]) {
  if (!labels.length) return "";
  if (labels.length <= 2) return labels.join(", ");
  return `${labels.length} modules`;
}

/**
 * Bar at the top of every page while files are uploading or being processed, saying how many
 * and into which module. Clicking it opens that module in the Knowledge base.
 */
export default function StatusBar({ documents, onOpen }: { documents: any[]; onOpen: (moduleId: string | null) => void }) {
  const items = useUploads();
  const up = uploadSummary(items);

  const processing = documents.filter((d) => d.status === "processing");
  const procLabels = Array.from(
    new Set(processing.map((d) => (d.module_title ? moduleName({ module_number: d.module_number, title: d.module_title }) : "General")))
  );
  const procModuleIds = Array.from(new Set(processing.map((d) => d.module_id || "")));

  if (!up.busy && !processing.length) return null;

  // Open the one module everything is going into, else "All content".
  const ids = new Set<string>([...(up.busy && up.activeModuleId !== null ? [up.activeModuleId] : []), ...procModuleIds]);
  const mixedUploads = up.busy && up.activeModuleId === null;
  const target = !mixedUploads && ids.size === 1 ? Array.from(ids)[0] : null;

  return (
    <div className="sticky top-14 lg:top-0 z-30 bg-surface/95 backdrop-blur border-b border-line">
      <button
        onClick={() => onOpen(target)}
        className="w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 py-2 flex items-center gap-3 text-left text-xs hover:bg-raised/40"
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin text-muted shrink-0" />
        <span className="min-w-0 flex-1 flex flex-wrap gap-x-4 gap-y-0.5">
          {up.busy && (
            <span className="text-fg">
              Uploading {up.activeCount} file{up.activeCount === 1 ? "" : "s"} to {where(up.activeModules)}
              <span className="text-subtle font-mono"> · {up.activePercent}%</span>
            </span>
          )}
          {processing.length > 0 && (
            <span className="text-muted">
              Processing {processing.length} file{processing.length === 1 ? "" : "s"} in {where(procLabels)}
            </span>
          )}
        </span>
        {up.busy && <ProgressBar value={up.activePercent} className="hidden sm:block w-28 shrink-0" />}
        <ChevronRight className="w-3.5 h-3.5 text-subtle shrink-0" />
      </button>
    </div>
  );
}
