import { toKey, type Period, type PeriodMode } from "@/lib/period";

const MODES: [PeriodMode, string][] = [
  ["day", "Daily"], ["week", "Weekly"], ["month", "Monthly"], ["year", "Yearly"], ["custom", "Custom"],
];
const field = "rounded-md bg-card px-3 py-2 text-sm text-foreground ring-1 ring-border";

export function PeriodFilter({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const { mode, from, to } = value;
  const year = Number(from.slice(0, 4)) || new Date().getFullYear();
  const month = Number(from.slice(5, 7)) || 1;
  const now = new Date().getFullYear();
  const years = Array.from({ length: 12 }, (_, i) => now + 1 - i);
  const setMonth = (y: number, m: number) => onChange({ ...value, from: toKey(new Date(y, m - 1, 1)) });

  return (
    <div className="mt-4 max-w-xl space-y-2">
      <div className="grid grid-cols-5 gap-1" role="group" aria-label="Reporting period">
        {MODES.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={mode === id}
            onClick={() => onChange({ ...value, mode: id })}
            className={`rounded-md py-2 text-xs font-semibold ${mode === id ? "bg-primary text-primary-foreground" : "border bg-card text-foreground"}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {mode === "month" && (
          <select aria-label="Month" className={field} value={month} onChange={(e) => setMonth(year, Number(e.target.value))}>
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i} value={i + 1}>{new Date(2000, i, 1).toLocaleDateString("en-IN", { month: "long" })}</option>
            ))}
          </select>
        )}
        {(mode === "month" || mode === "year") && (
          <select aria-label="Year" className={field} value={year} onChange={(e) => setMonth(Number(e.target.value), month)}>
            {years.map((y) => <option key={y}>{y}</option>)}
          </select>
        )}
        {mode !== "month" && mode !== "year" && (
          <input type="date" className={field} value={from}
            aria-label={mode === "custom" ? "Start date" : mode === "week" ? "Any day in the week" : "Day"}
            onChange={(e) => onChange({ ...value, from: e.target.value })} />
        )}
        {mode === "custom" && (
          <input type="date" aria-label="End date" className={field} value={to} min={from}
            onChange={(e) => onChange({ ...value, to: e.target.value })} />
        )}
      </div>
    </div>
  );
}
