export type PeriodMode = "day" | "week" | "month" | "year" | "custom";
export type Period = { mode: PeriodMode; from: string; to: string };

export const toKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function parseKey(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return toKey(d) === key ? d : null;
}

/** Local-time range: start is inclusive, end is exclusive. */
export function getRange({ mode, from, to }: Period): { start: Date; end: Date } | null {
  const a = parseKey(from);
  if (!a) return null;
  const y = a.getFullYear();
  const m = a.getMonth();
  const d = a.getDate();
  if (mode === "day") return { start: a, end: new Date(y, m, d + 1) };
  if (mode === "week") {
    const monday = d - ((a.getDay() + 6) % 7);
    return { start: new Date(y, m, monday), end: new Date(y, m, monday + 7) };
  }
  if (mode === "month") return { start: new Date(y, m, 1), end: new Date(y, m + 1, 1) };
  if (mode === "year") return { start: new Date(y, 0, 1), end: new Date(y + 1, 0, 1) };
  const b = parseKey(to);
  if (!b || b < a) return null;
  return { start: a, end: new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1) };
}
