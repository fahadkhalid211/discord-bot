import { getDb } from "./db";
import type { ContextSource } from "./groq";
import { moduleLabel } from "./search";
import { moduleNumberOf, sortModules } from "./moduleOrder";

const NO_BREAKDOWN = "(No breakdown of this module is available yet.)";

/**
 * Material for "give me an overview of the course / of Module 3": every requested module with
 * its lessons' summaries (major + minor points), squeezed to fit `budgetChars`. A normal search
 * only returns a few passages, which is why overview answers used to cover just 2-3 modules.
 */
export async function buildOverviewSources(moduleNumbers: number[] | null, budgetChars: number) {
  const db = getDb();
  const mods = sortModules((await db.execute("SELECT id, module_number, title FROM modules")).rows as any[]).map((m) => ({
    id: String(m.id),
    number: moduleNumberOf(m),
    title: String(m.title),
  }));
  const wanted = moduleNumbers?.length ? mods.filter((m) => m.number !== null && moduleNumbers.includes(m.number)) : mods;

  const docs = (
    await db.execute(`
      SELECT d.id, d.title, d.module_id, d.summary,
             (SELECT c.content FROM chunks c WHERE c.document_id = d.id ORDER BY c.rowid LIMIT 1) AS first_chunk
      FROM documents d
      WHERE d.status = 'ready' AND COALESCE(d.file_type, '') != 'mentor_faq'
    `)
  ).rows.map((d) => ({
    id: String(d.id),
    title: String(d.title),
    moduleId: d.module_id ? String(d.module_id) : null,
    summary: d.summary && String(d.summary) !== "(no content to summarise)" ? String(d.summary) : null,
    start: d.first_chunk ? String(d.first_chunk) : "",
  }));
  const byTitle = (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title, undefined, { numeric: true });

  const groups: Array<{ label: string; moduleLabel: string | null; lessons: typeof docs }> = wanted.map((m) => {
    const label = moduleLabel({ module_number: m.number, module_title: m.title }) || m.title;
    return { label, moduleLabel: label, lessons: docs.filter((d) => d.moduleId === m.id).sort(byTitle) };
  });
  if (!moduleNumbers?.length) {
    const general = docs.filter((d) => !d.moduleId).sort(byTitle);
    if (general.length) groups.push({ label: "General lessons (not in a module)", moduleLabel: null, lessons: general });
  }

  const perGroup = Math.max(350, Math.floor(budgetChars / Math.max(1, groups.length)));
  const usedDocIds = new Set<string>();

  // Most detailed rendering that fits each group's share: full summaries → first lines only → titles.
  const render = (lessons: typeof docs, level: 0 | 1 | 2) =>
    lessons
      .map((d) => {
        if (level === 2) return `- ${d.title}`;
        const body = d.summary
          ? level === 0
            ? d.summary
            : d.summary.split("\n")[0]
          : `(lesson start) ${d.start.replace(/\s+/g, " ").slice(0, level === 0 ? 400 : 160)}`;
        return `Lesson: ${d.title}\n${body}`;
      })
      .join("\n\n");

  const sources: ContextSource[] = groups.map((g) => {
    if (!g.lessons.length) {
      return { label: `${g.label} — lesson summaries`, module_label: g.moduleLabel, content: NO_BREAKDOWN };
    }
    let content = render(g.lessons, 0);
    if (content.length > perGroup) content = render(g.lessons, 1);
    if (content.length > perGroup) content = render(g.lessons, 2);
    if (content.length > perGroup) content = content.slice(0, perGroup) + "\n…";
    g.lessons.forEach((d) => usedDocIds.add(d.id));
    return { label: `${g.label} — lesson summaries`, module_label: g.moduleLabel, content };
  });

  // Modules the student asked about that don't exist here at all: say so explicitly, or the model
  // fills the gap by guessing.
  for (const n of moduleNumbers || []) {
    if (!mods.some((m) => m.number === n)) {
      sources.push({ label: `Module ${n} — lesson summaries`, module_label: `Module ${n}`, content: NO_BREAKDOWN });
    }
  }

  return { sources, documentIds: Array.from(usedDocIds) };
}
