/**
 * Course order for modules: by module number, taken from the Number field or, when that was
 * left empty, from the title ("Module 3 – Pricing", "3. Pricing", "M3"). Unnumbered modules go
 * last, alphabetically (with natural number order, so "Part 2" comes before "Part 10").
 * Pure functions: used by the API, the dashboard and the bot alike.
 */

export function numberFromTitle(title: unknown): number | null {
  const t = String(title ?? "").trim();
  const m = t.match(/\bmod(?:ule)?\s*#?\s*(\d{1,3})\b/i) || t.match(/^m(\d{1,3})\b/i) || t.match(/^(\d{1,3})\s*[.):\-–—]/);
  return m ? Number(m[1]) : null;
}

export function moduleNumberOf(m: { module_number?: unknown; title?: unknown }): number | null {
  const n = m.module_number;
  if (n !== null && n !== undefined && n !== "" && Number.isFinite(Number(n))) return Number(n);
  return numberFromTitle(m.title);
}

export function compareModules(a: { module_number?: unknown; title?: unknown }, b: { module_number?: unknown; title?: unknown }) {
  const na = moduleNumberOf(a);
  const nb = moduleNumberOf(b);
  if (na !== null && nb !== null && na !== nb) return na - nb;
  if (na === null && nb !== null) return 1;
  if (na !== null && nb === null) return -1;
  return String(a.title ?? "").localeCompare(String(b.title ?? ""), undefined, { numeric: true, sensitivity: "base" });
}

export function sortModules<T extends { module_number?: unknown; title?: unknown }>(list: T[]): T[] {
  return [...list].sort(compareModules);
}
