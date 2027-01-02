import { useMutation } from "@tanstack/react-query";
import { getAiInsights } from "@/lib/insights.functions";
import type { DebtEntry } from "@/lib/debts";
import { toKey } from "@/lib/period";

const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const card = "rounded-xl border bg-card p-4";

export function UpcomingPayments({ entries }: { entries: DebtEntry[] }) {
  const today = toKey(new Date());
  const due = entries
    .filter((d) => d.status === "pending" && d.due_date && Number(d.remaining_amount) > 0)
    .sort((a, b) => a.due_date!.localeCompare(b.due_date!));
  return (
    <section id="upcoming" className={card}>
      <h2 className="font-semibold">Upcoming payments</h2>
      {due.length === 0 && <p className="mt-2 text-sm text-muted-foreground">No pending payments with a due date.</p>}
      {due.map((d) => {
        const day = d.due_date!.slice(0, 10);
        return (
          <div key={d.id} className="mt-2 flex justify-between gap-3 border-t pt-2 text-sm">
            <div>
              <p>{d.from_person === "You" ? "You owe" : `${d.from_person} owes`} {d.to_person === "You" ? "you" : d.to_person}</p>
              <p className={day < today ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{day < today ? "Overdue since" : "Due"} {new Date(`${day}T12:00:00`).toLocaleDateString("en-IN", { dateStyle: "medium" })}</p>
            </div>
            <b>{inr(Number(d.remaining_amount))}</b>
          </div>
        );
      })}
    </section>
  );
}

export function AiInsights({ period, count, categories }: { period: string; count: number; categories: { name: string; total: number }[] }) {
  const ai = useMutation({ mutationFn: () => getAiInsights({ data: { period, count, categories } }) });
  return (
    <section id="insights" className="rounded-xl bg-ink p-4 text-paper">
      <h2 className="font-semibold">AI insights</h2>
      <p className="mt-1 text-xs text-paper/70">Sends this period’s category totals to Google Gemini.</p>
      {count < 3 ? <p className="mt-3 text-sm">Add at least 3 expenses in this period to get insights.</p> : (
        <button type="button" disabled={ai.isPending} onClick={() => ai.mutate()} className="mt-3 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">{ai.isPending ? "Analysing…" : "Generate insights"}</button>
      )}
      {ai.isError && <p role="alert" className="mt-3 text-sm">Could not generate insights: {ai.error.message}</p>}
      {ai.data && count >= 3 && <p className="mt-3 whitespace-pre-line text-sm">{ai.data}</p>}
    </section>
  );
}
