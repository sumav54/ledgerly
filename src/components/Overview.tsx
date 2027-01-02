import { useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { toKey } from "@/lib/period";
import { ReceiptAttachment } from "@/components/ReceiptAttachment";
import { ReceiptViewer } from "@/components/ReceiptViewer";
import { uploadReceipt, removeReceipt } from "@/lib/receipts";

export type Entry = { id: string; title: string; category: string; date: string; amount: number; gross: number; locked: boolean; receipt_path: string | null };
const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const card = "min-w-0 rounded-xl border bg-card p-4 shadow-sm";
const input = "min-w-0 rounded-md border bg-card px-3 py-2 text-sm";
const COLORS = ["#059669", "#1e3a5f", "#e76f6f", "#d97706", "#0891b2", "#7c6fb0", "#64748b", "#84a98c"];

export function Overview({ range, expenses, budget, userId, onDeleted, comparison }: {
  range: { start: Date; end: Date };
  expenses: Entry[];
  budget: { percentUsed: number; remaining: number } | null;
  userId: string;
  onDeleted: (id: string) => void;
  comparison: number | null;
}) {
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [month, setMonth] = useState("");
  const [editing, setEditing] = useState<Entry | null>(null);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [removeExistingReceipt, setRemoveExistingReceipt] = useState(false);
  const [receiptProgress, setReceiptProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const total = expenses.reduce((t, r) => t + r.amount, 0);
  const byCategory = new Map<string, number>();
  for (const r of expenses) byCategory.set(r.category, (byCategory.get(r.category) ?? 0) + r.amount);
  const slices = [...byCategory].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);

  const monthly = range.end.getTime() - range.start.getTime() > 62 * 864e5;
  const bucket = (d: Date) => d.toLocaleDateString("en-IN", monthly ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" });
  const points = new Map<string, number>();
  for (const d = new Date(range.start); d < range.end; d.setDate(d.getDate() + 1)) points.set(bucket(d), 0);
  for (const r of expenses) { const k = bucket(new Date(r.date)); points.set(k, (points.get(k) ?? 0) + r.amount); }

  const months = useMemo(() => [...new Set(expenses.map((r) => toKey(new Date(r.date)).slice(0, 7)))].sort().reverse(), [expenses]);
  const rows = expenses.filter((r) => (!category || r.category === category) && (!month || toKey(new Date(r.date)).startsWith(month)) && r.title.toLowerCase().includes(search.toLowerCase()));

  async function finish(request: PromiseLike<{ error: { message: string } | null }>, message: string) {
    setBusy(true);
    const { error } = await request;
    setBusy(false);
    if (error) return void toast.error(error.message);
    setEditing(null);
    toast.success(message);
    client.invalidateQueries({ queryKey: ["expenses"] });
  }

  async function deleteEntry(entry: Entry) {
    if (!window.confirm("Delete this entry?")) return;
    setEditing(null);
    setBusy(true);
    const { data, error } = await supabase
      .from("expenses")
      .delete()
      .select("id, receipt_path")
      .eq("id", entry.id)
      .eq("user_id", userId);
    setBusy(false);
    if (error) {
      console.error("Could not delete expense", {
        expenseId: entry.id,
        userId,
        error,
      });
      toast.error(`Could not delete expense: ${error.message}`);
      return;
    }
    const receiptPath = data?.[0]?.receipt_path;
    if (receiptPath) {
      try {
        await removeReceipt(receiptPath);
      } catch (storageError) {
        console.error("Could not delete expense receipt file", { expenseId: entry.id, receiptPath, storageError });
        toast.error("Expense deleted, but receipt file could not be removed");
      }
    }
    if (!data?.length) {
      const message = "Delete was blocked or the row was not found. Check the expenses DELETE RLS policy.";
      console.error("Could not delete expense", {
        expenseId: entry.id,
        userId,
        deletedRows: data,
        message,
      });
      toast.error(message);
      return;
    }
    onDeleted(entry.id);
    toast.success("Expense deleted");
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const old = editing!;
    const f = new FormData(e.currentTarget);
    const title = String(f.get("title")).trim();
    const day = String(f.get("date"));
    setBusy(true);
    let uploadedPath: string | null = null;
    if (receiptFile) {
      try {
        uploadedPath = await uploadReceipt(userId, old.id, receiptFile, setReceiptProgress);
      } catch (error) {
        setBusy(false);
        console.error("Could not upload edited receipt", error);
        toast.error(error instanceof Error ? error.message : "Could not upload receipt");
        return;
      }
    }
    const { error } = await supabase.from("expenses").update({
      category: String(f.get("category")).trim(),
      ...(title !== old.title && { merchant: title }),
      ...(day !== toKey(new Date(old.date)) && { spent_at: new Date(`${day}T12:00:00`).toISOString() }),
      ...(!old.locked && { amount: Number(f.get("amount")) }),
      ...(uploadedPath ? { receipt_path: uploadedPath } : {}),
      ...(removeExistingReceipt && !uploadedPath ? { receipt_path: null } : {}),
    }).eq("id", old.id).eq("user_id", userId);
    setBusy(false);
    if (error) {
      if (uploadedPath && uploadedPath !== old.receipt_path) {
        try {
          await removeReceipt(uploadedPath);
        } catch (cleanupError) {
          console.error("Could not remove failed edited receipt upload", cleanupError);
        }
      }
      console.error("Could not update expense", error);
      toast.error(error.message);
      return;
    }
    setEditing(null);
    setReceiptFile(null);
    setRemoveExistingReceipt(false);
    setReceiptProgress(0);
    if (removeExistingReceipt && old.receipt_path && !uploadedPath) {
      try {
        await removeReceipt(old.receipt_path);
      } catch (storageError) {
        console.error("Could not remove edited receipt file", storageError);
        toast.error("Expense updated, but receipt file could not be removed");
      }
    }
    toast.success("Expense updated");
    client.invalidateQueries({ queryKey: ["expenses"] });
  }

  const stats = [
    ["Total expenses", inr(total)],
    ["Entries", String(expenses.length)],
    ["Average expense", inr(expenses.length ? total / expenses.length : 0)],
    ["Top category", slices[0]?.name ?? "—"],
    ["Monthly comparison", comparison === null ? "—" : comparison >= 0 ? `You spent ${comparison}% more than last month` : `You spent ${Math.abs(comparison)}% less than last month`],
  ];

  function exportCsv() {
    const lines = ["Title,Category,Date,Amount", ...rows.map((r) => `"${r.title.replaceAll('"', '""')}","${r.category}",${toKey(new Date(r.date))},${r.amount}`)];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `ledgerly-${month || "report"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function exportPdf() {
    const html = `<html><head><title>Ledgerly report</title></head><body><h1>Ledgerly monthly report</h1><p>Total: ${inr(total)} · Entries: ${expenses.length}</p><table border="1" cellpadding="6"><tr><th>Title</th><th>Category</th><th>Date</th><th>Amount</th></tr>${rows.map((r) => `<tr><td>${r.title}</td><td>${r.category}</td><td>${toKey(new Date(r.date))}</td><td>${inr(r.amount)}</td></tr>`).join("")}</table></body></html>`;
    const win = window.open("", "_blank");
    if (!win) return toast.error("Allow pop-ups to export a PDF");
    win.document.write(html);
    win.document.close();
    win.focus();
    win.print();
  }

  return (
    <div id="overview" className="space-y-4">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {stats.map(([label, value]) => <div key={label} className={card}><p className="text-sm text-muted-foreground">{label}</p><p className="mt-2 break-words text-2xl font-semibold">{value}</p></div>)}
      </div>
      <section className={card}>
        <h2 className="font-semibold">Spending over time</h2>
        <div className="mt-3 h-64">
          <ResponsiveContainer>
            <BarChart data={[...points].map(([label, value]) => ({ label, value }))}>
              <XAxis dataKey="label" fontSize={11} /><YAxis fontSize={11} width={55} />
              <Tooltip formatter={(v) => inr(Number(v))} />
              <Bar dataKey="value" name="Expenses" fill="#059669" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        <section className={card}>
          <h2 className="font-semibold">Spending breakdown</h2>
          {slices.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">No expenses in this period.</p> : (
            <div className="h-48">
              <ResponsiveContainer>
                <PieChart>
                  <Pie data={slices} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80}>
                    {slices.map((s, i) => <Cell key={s.name} fill={COLORS[i % COLORS.length]} />)}
                  </Pie>
                  <Tooltip formatter={(v) => inr(Number(v))} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
          <p className="text-xs">{slices.map((s, i) => <span key={s.name} className="mr-3 inline-block"><span style={{ color: COLORS[i % COLORS.length] }}>●</span> {s.name} {inr(s.value)}</span>)}</p>
        </section>
        <section className={card}>
          <h2 className="font-semibold">This month’s budget</h2>
          {budget ? <>
            <progress className="mt-4 w-full" style={{ accentColor: budget.percentUsed >= 100 ? "#dc2626" : budget.percentUsed >= 80 ? "#eab308" : "#059669" }} max={100} value={Math.min(budget.percentUsed, 100)} aria-label="Budget used" />
            <p className={`mt-2 text-sm ${budget.remaining < 0 ? "text-destructive" : ""}`}>{Math.round(budget.percentUsed)}% used · {inr(Math.abs(budget.remaining))} {budget.remaining < 0 ? "over" : "left"}</p>
          </> : <p className="mt-2 text-sm text-muted-foreground">No budget to show yet.</p>}
          {slices[0] && total > 0 && <p className="mt-6 rounded-lg bg-muted p-3 text-sm">{slices[0].name} is {Math.round((slices[0].value / total) * 100)}% of spending in this period.</p>}
        </section>
      </div>
      <section className={card}>
        <div className="flex flex-wrap gap-2">
          <h2 className="mr-auto font-semibold">Transactions</h2>
          <input className={input} placeholder="Search" aria-label="Search transactions" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className={input} aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {slices.map((s) => <option key={s.name}>{s.name}</option>)}
          </select>
          <select className={input} aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
            <option value="">All months</option>
            {months.map((value) => <option key={value} value={value}>{new Date(`${value}-01T12:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</option>)}
          </select>
          <button type="button" onClick={exportCsv} className="rounded-md border px-3 py-2 text-sm">CSV</button>
          <button type="button" onClick={exportPdf} className="rounded-md border px-3 py-2 text-sm">PDF</button>
        </div>
        {editing && (
          <form key={editing.id} onSubmit={save} className="mt-3 grid gap-2 sm:grid-cols-3">
            <input name="title" required defaultValue={editing.title} aria-label="Title" className={input} />
            <input name="category" required defaultValue={editing.category} aria-label="Category" className={input} />
            <input name="date" type="date" required defaultValue={toKey(new Date(editing.date))} aria-label="Date" className={input} />
            <input name="amount" type="number" min="0.01" step="0.01" required disabled={editing.locked} defaultValue={editing.gross} aria-label="Amount" className={input} />
            <ReceiptAttachment
              file={receiptFile}
              existingPath={removeExistingReceipt ? null : editing.receipt_path}
              onFile={setReceiptFile}
              onRemoveExisting={() => setRemoveExistingReceipt(true)}
            />
            {receiptFile && busy && receiptProgress > 0 && <p className="text-xs">Uploading receipt… {receiptProgress}%</p>}
            <button disabled={busy} className="rounded-md bg-primary py-2 text-sm font-semibold text-primary-foreground">Save</button>
            <button type="button" onClick={() => setEditing(null)} className="rounded-md border py-2 text-sm">Cancel</button>
          </form>
        )}
        <div className="mt-3 max-h-96 overflow-auto">
          {rows.map((r) => (
            <div key={r.id} className="flex items-center gap-2 border-t py-2 text-sm">
              <div className="min-w-0 flex-1"><p className="truncate">{r.title}</p><p className="text-xs text-muted-foreground">{r.category} · {new Date(r.date).toLocaleDateString("en-IN", { dateStyle: "medium" })}</p></div>
              <b className="text-destructive">−{inr(r.amount)}</b>
              {r.receipt_path && <ReceiptViewer path={r.receipt_path} title={r.title} />}
              <button type="button" aria-label={`Edit ${r.title}`} onClick={() => { setEditing(r); setReceiptFile(null); setRemoveExistingReceipt(false); }} className="p-2"><Pencil className="size-4" /></button>
              <button type="button" aria-label={`Delete ${r.title}`} disabled={busy} title="Delete" className="p-2 disabled:opacity-30"
                onClick={() => void deleteEntry(r)}><Trash2 className="size-4" /></button>
            </div>
          ))}
          {rows.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">No matching transactions.</p>}
        </div>
      </section>
    </div>
  );
}
