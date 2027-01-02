import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";

type Recurring = {
  id: string;
  amount: number;
  category: string;
  merchant: string | null;
  note: string | null;
  due_day: number;
  next_due_date: string;
  active: boolean;
};

const addMonth = (date: string, day: number) => {
  const current = new Date(`${date}T12:00:00`);
  const next = new Date(current.getFullYear(), current.getMonth() + 1, 1, 12);
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(day, lastDay));
  return next.toISOString().slice(0, 10);
};

export function RecurringExpenses({ userId }: { userId: string }) {
  const client = useQueryClient();
  const [rows, setRows] = useState<Recurring[]>([]);
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("Other");
  const [merchant, setMerchant] = useState("");
  const [dueDay, setDueDay] = useState("1");

  async function load() {
    const { data, error } = await supabase
      .from("recurring_expenses")
      .select("id, amount, category, merchant, note, due_day, next_due_date, active")
      .eq("user_id", userId)
      .eq("active", true)
      .order("next_due_date");
    if (error) {
      console.error("Could not load recurring expenses", error);
      return;
    }
    setRows((data ?? []) as Recurring[]);

    const today = new Date().toISOString().slice(0, 10);
    for (const row of (data ?? []) as Recurring[]) {
      let next = row.next_due_date;
      let inserted = false;
      while (next <= today) {
        const { error: insertError } = await supabase.from("expenses").insert({
          user_id: userId,
          amount: Number(row.amount),
          category: row.category,
          merchant: row.merchant,
          note: row.note,
          source: "recurring",
          raw_input: "Recurring expense",
          spent_at: `${next}T12:00:00.000Z`,
        });
        if (insertError) {
          console.error("Could not add recurring expense", { row, insertError });
          toast.error(`Recurring expense failed: ${insertError.message}`);
          break;
        }
        inserted = true;
        next = addMonth(next, row.due_day);
      }
      if (inserted) {
        await supabase.from("recurring_expenses").update({ next_due_date: next }).eq("id", row.id).eq("user_id", userId);
        client.invalidateQueries({ queryKey: ["expenses"] });
      }
    }
  }

  useEffect(() => {
    void load();
  }, [userId]);

  async function add() {
    const parsedAmount = Number(amount);
    const day = Number(dueDay);
    if (!parsedAmount || day < 1 || day > 31) return;
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), Math.min(day, new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()), 12);
    if (next < new Date(new Date().toISOString().slice(0, 10) + "T12:00:00")) next.setMonth(next.getMonth() + 1);
    const { error } = await supabase.from("recurring_expenses").insert({
      user_id: userId,
      amount: parsedAmount,
      category,
      merchant: merchant.trim() || null,
      note: merchant.trim() ? null : "Recurring expense",
      due_day: day,
      next_due_date: next.toISOString().slice(0, 10),
    });
    if (error) {
      console.error("Could not add recurring expense", error);
      toast.error(`Could not add recurring expense: ${error.message}`);
      return;
    }
    setAmount("");
    setMerchant("");
    toast.success("Recurring expense added");
    await load();
  }

  return (
    <section className="glass-panel p-4" aria-label="Recurring expenses">
      <h2 className="font-display text-lg">Recurring expenses</h2>
      <p className="mt-1 text-sm text-muted-foreground">Due monthly entries are added when Ledgerly opens.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-5">
        <input value={amount} onChange={(e) => setAmount(e.target.value)} type="number" min="0.01" placeholder="Amount" className="rounded-md border bg-card px-3 py-2 text-sm" />
        <input value={merchant} onChange={(e) => setMerchant(e.target.value)} placeholder="Name" className="rounded-md border bg-card px-3 py-2 text-sm" />
        <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category" className="rounded-md border bg-card px-3 py-2 text-sm" />
        <input value={dueDay} onChange={(e) => setDueDay(e.target.value)} type="number" min="1" max="31" placeholder="Due day" className="rounded-md border bg-card px-3 py-2 text-sm" />
        <button onClick={() => void add()} className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground">Add recurring</button>
      </div>
      {rows.length > 0 && <div className="mt-3 space-y-2">{rows.map((row) => <div key={row.id} className="flex justify-between rounded-md border p-3 text-sm"><span>{row.merchant || row.category}</span><span>₹{Number(row.amount).toLocaleString("en-IN")} · day {row.due_day}</span></div>)}</div>}
    </section>
  );
}
