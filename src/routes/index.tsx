import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import {
  CATEGORIES,
  parseExpenseReceipt,
  parseExpenseText,
  type ParsedExpense,
} from "@/lib/expenses.functions";
import { ReceiptCamera } from "@/components/ReceiptCamera";
import { getBudgetStatus, getNetExpenseAmount } from "@/lib/budget";
import { toast } from "sonner";
import { DebtCircle } from "@/components/DebtCircle";
import { Button } from "@/components/ui/button";
import { Camera, ChartNoAxesColumnIncreasing, Home, LogOut, Plus, ReceiptText, Sparkles, Users, WalletCards } from "lucide-react";
import { buildExpenseSplits, type DebtEntry, type PayerType } from "@/lib/debts";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Ledgerly — Smart expense ledger" },
      {
        name: "description",
        content:
          "Type 'spent 250 on lunch with Rahul' and Ledgerly turns it into an amount, a category and a split. Scan receipts too.",
      },
      { property: "og:title", content: "Ledgerly — Smart expense ledger" },
      {
        property: "og:description",
        content: "Plain-language expense tracking with automatic categories and splits.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Dashboard,
});

type ExpenseRow = {
  id: string;
  amount: number | string;
  category: string;
  due_date: string | null;
  items: unknown;
  merchant: string | null;
  note: string | null;
  splits: unknown;
  spent_at: string;
  source: string;
  paid_by: string;
  roast: string | null;
};

type Split = { person: string; share: number };

const CATEGORY_TONE: Record<string, string> = {
  "Food & Drink": "bg-accent-soft text-accent",
  Transport: "bg-sky-soft text-sky",
  Groceries: "bg-accent-soft text-accent",
  Shopping: "bg-violet-soft text-violet",
  "Bills & Utilities": "bg-gold-soft text-gold",
  Entertainment: "bg-violet-soft text-violet",
  Health: "bg-accent-soft text-accent",
  Travel: "bg-sky-soft text-sky",
  Other: "bg-muted text-muted-foreground",
};

const CATEGORY_GLYPH: Record<string, string> = {
  "Food & Drink": "▣",
  Transport: "▢",
  Groceries: "▤",
  Shopping: "▥",
  "Bills & Utilities": "▦",
  Entertainment: "▧",
  Health: "▨",
  Travel: "▩",
  Other: "▪",
};

const inr = (n: number) =>
  "₹" + Math.round(n).toLocaleString("en-IN", { maximumFractionDigits: 0 });

function splitsOf(row: ExpenseRow): Split[] {
  return Array.isArray(row.splits) ? (row.splits as Split[]) : [];
}

function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const date = d.toLocaleDateString("en-IN", { month: "short", day: "numeric" });
  if (same(d, today)) return `Today · ${date}`;
  if (same(d, yest)) return `Yesterday · ${date}`;
  return date;
}

function Dashboard() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [input, setInput] = useState("");
  const [draft, setDraft] = useState<ParsedExpense | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const parseText = useServerFn(parseExpenseText);
  const parseReceipt = useServerFn(parseExpenseReceipt);

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      setAuthReady(true);
    });
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (authReady && !session) navigate({ to: "/auth" });
  }, [authReady, session, navigate]);

  const expensesQuery = useQuery({
    queryKey: ["expenses", session?.user.id],
    enabled: !!session,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("expenses")
        .select("id, amount, category, merchant, note, items, due_date, splits, spent_at, source, paid_by, roast")
        .order("spent_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as ExpenseRow[];
    },
  });

  const debtEntriesQuery = useQuery({
    queryKey: ["debt-entries", session?.user.id],
    enabled: !!session,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("debt_entries")
        .select(
          "id, expense_id, from_person, to_person, total_amount, cash_returned_amount, returned_amount, remaining_amount, due_date, status, created_at",
        )
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as DebtEntry[];
    },
  });

  const budgetQuery = useQuery({
    queryKey: ["monthly-budget", session?.user.id],
    enabled: !!session,
    queryFn: async () => {
      if (!session) return null;
      const { data, error } = await supabase
        .from("monthly_budgets")
        .select("monthly_limit")
        .eq("user_id", session.user.id)
        .maybeSingle();
      if (error) throw error;
      return data?.monthly_limit ?? null;
    },
  });

  const [budgetInput, setBudgetInput] = useState("");

  useEffect(() => {
    if (budgetQuery.data !== undefined) {
      setBudgetInput(budgetQuery.data === null ? "" : String(budgetQuery.data));
    }
  }, [budgetQuery.data]);

  const budgetMutation = useMutation({
    mutationFn: async (monthlyLimit: number | null) => {
      if (!session) throw new Error("Not signed in");

      if (monthlyLimit === null) {
        const { error } = await supabase
          .from("monthly_budgets")
          .delete()
          .eq("user_id", session.user.id);
        if (error) throw error;
        return null;
      }

      const { error } = await supabase.from("monthly_budgets").upsert(
        {
          user_id: session.user.id,
          monthly_limit: monthlyLimit,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" },
      );
      if (error) throw error;
      return monthlyLimit;
    },
    onSuccess: (monthlyLimit) => {
      if (!session) return;
      queryClient.setQueryData(["monthly-budget", session.user.id], monthlyLimit);
      setBudgetInput(monthlyLimit === null ? "" : String(monthlyLimit));
      toast.success(monthlyLimit === null ? "Monthly budget removed" : "Monthly budget saved");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not save your monthly budget"),
  });

  const parseMutation = useMutation({
    mutationFn: async (text: string) => parseText({ data: { text } }),
    onSuccess: (parsed) =>
      setDraft({
        ...parsed,
        detectedPayerType: parsed.payer_type,
        detectedPayerName: parsed.payer_name,
      }),
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not read that"),
  });

  const receiptMutation = useMutation({
    mutationFn: async (file: File) => {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Could not read that image"));
        reader.readAsDataURL(file);
      });
      return parseReceipt({ data: { imageDataUrl: dataUrl, mediaType: file.type } });
    },
    onSuccess: (parsed) =>
      setDraft({
        ...parsed,
        detectedPayerType: parsed.payer_type,
        detectedPayerName: parsed.payer_name,
      }),
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not read that receipt"),
  });

  const saveMutation = useMutation({
    mutationFn: async (parsed: ParsedExpense) => {
      if (!session) throw new Error("Not signed in");
      const payer = buildExpenseSplits(
        parsed.amount,
        parsed.payer_type,
        parsed.payer_name,
        parsed.participants,
      );
      if (!payer) throw new Error("Choose who paid and enter the payer's name before saving");
      const spentAt = parsed.date
        ? new Date(`${parsed.date}T12:00:00.000`).toISOString()
        : undefined;
      const { error } = await supabase.from("expenses").insert({
        user_id: session.user.id,
        amount: parsed.amount,
        category: parsed.category,
        merchant: parsed.merchant,
        note: parsed.note,
        items: parsed.items,
        due_date: parsed.dueDate || null,
        raw_input: parsed.rawInput ?? null,
        source: parsed.rawInput === "Receipt scan" ? "receipt" : "text",
        paid_by: payer.paidBy,
        roast: parsed.roast || null,
        splits: payer.splits,
        ...(spentAt ? { spent_at: spentAt } : {}),
      });
      if (error) throw error;
    },
    onSuccess: (_data, savedExpense) => {
      setDraft(null);
      setInput("");
      queryClient.invalidateQueries({ queryKey: ["expenses"] });
      queryClient.invalidateQueries({ queryKey: ["debt-entries"] });
      const savedDate = savedExpense.date ? new Date(`${savedExpense.date}T12:00:00.000`) : new Date();
      const savedThisMonth =
        savedDate.getMonth() === new Date().getMonth() &&
        savedDate.getFullYear() === new Date().getFullYear();
      const budgetImpact =
        savedExpense.payer_type === "me" && savedThisMonth ? savedExpense.amount : 0;
      const budgetStatus = getBudgetStatus(monthTotal + budgetImpact, budgetQuery.data ?? null);
      const budgetNotice = budgetStatus
        ? budgetStatus.overBudget
          ? `${inr(Math.abs(budgetStatus.remaining))} over your monthly budget.`
          : `${inr(budgetStatus.remaining)} left this month.`
        : "Set a monthly budget to see what’s left this month.";
      toast.success("Expense saved", {
        description: `${draft?.merchant || draft?.category || "New expense"} · ${budgetNotice}`,
      });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not save that"),
  });

  const expenses = useMemo(() => expensesQuery.data ?? [], [expensesQuery.data]);
  const debtEntries = useMemo(() => debtEntriesQuery.data ?? [], [debtEntriesQuery.data]);
  const debtEntriesError = debtEntriesQuery.error?.message ?? null;

  const { monthTotal, byCategory, grouped } = useMemo(() => {
    const now = new Date();
    const inMonth = expenses.filter((e) => {
      const d = new Date(e.spent_at);
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    });
    const netAmount = (expense: ExpenseRow) => getNetExpenseAmount(expense, debtEntries);
    const monthTotal = inMonth.reduce((sum, expense) => sum + netAmount(expense), 0);

    const catMap = new Map<string, number>();
    for (const e of inMonth) {
      catMap.set(e.category, (catMap.get(e.category) ?? 0) + netAmount(e));
    }
    const byCategory = [...catMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);

    const grouped: { label: string; rows: ExpenseRow[] }[] = [];
    for (const e of expenses) {
      const label = dayLabel(e.spent_at);
      const last = grouped[grouped.length - 1];
      if (last && last.label === label) last.rows.push(e);
      else grouped.push({ label, rows: [e] });
    }

    return { monthTotal, byCategory, grouped };
  }, [debtEntries, expenses]);

  const maxCategory = byCategory[0]?.[1] ?? 1;
  const monthLabel = new Date().toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const busy = parseMutation.isPending || receiptMutation.isPending;
  const monthlyBudgetLimit = budgetQuery.data ?? null;
  const budgetStatus = debtEntriesQuery.isSuccess
    ? getBudgetStatus(monthTotal, monthlyBudgetLimit)
    : null;
  const budgetNumber = Number(budgetInput);

  if (!authReady || !session) {
    return (
      <div className="grid min-h-screen place-items-center bg-background">
        <p className="label-caps">Loading your ledger…</p>
      </div>
    );
  }

  const initials = (session.user.email ?? "??").slice(0, 2).toUpperCase();
  const draftPeople = draft ? ["You", ...draft.participants] : [];
  const draftPayer = draft
    ? buildExpenseSplits(draft.amount, draft.payer_type, draft.payer_name, draft.participants)
    : null;
  const canSaveDraft = Boolean(draft && draftPayer && debtEntriesQuery.isSuccess);

  const averageSpend = expenses.length ? monthTotal / expenses.length : 0;

  return (
    <main className="min-h-screen bg-background text-foreground sm:p-5">
      <div className="app-shell relative mx-auto min-h-screen w-full overflow-hidden sm:min-h-[900px] sm:max-w-[460px] sm:rounded-[2rem] sm:ring-8 sm:ring-ink">
        <header className="bg-ink px-5 pb-20 pt-8 text-paper">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-paper/70">Welcome back,</p>
              <h1 className="font-display text-2xl">Ledgerly</h1>
            </div>
            <Button variant="ghost" size="icon" title="Sign out" className="rounded-full bg-paper/10 text-paper hover:bg-paper/20 hover:text-paper" onClick={async () => { await supabase.auth.signOut(); navigate({ to: "/auth" }); }}>
              <LogOut />
              <span className="sr-only">Sign out {initials}</span>
            </Button>
          </div>
          <div className="mt-6 grid grid-cols-3 gap-2" aria-label="Reporting period">
            <Button className="bg-paper text-ink hover:bg-paper/90">30 days</Button>
            <Button variant="ghost" className="bg-paper/10 text-paper hover:bg-paper/20 hover:text-paper">90 days</Button>
            <Button variant="ghost" className="bg-paper/10 text-paper hover:bg-paper/20 hover:text-paper">Yearly</Button>
          </div>
        </header>

        <div className="relative -mt-12 space-y-5 px-4 pb-28">
          <section className="glass-panel p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="label-caps">Total spending · {monthLabel}</p>
                <p className="mt-1 font-display text-3xl">
                  {debtEntriesQuery.isSuccess ? inr(monthTotal) : "Loading…"}
                </p>
              </div>
              <span className="rounded-md bg-accent-soft px-2 py-1 text-xs font-bold text-ink">{expenses.length} entries</span>
            </div>
            <div className="mt-5 flex items-center justify-between text-xs"><span className="text-muted-foreground">Top category</span><span className="font-bold">{byCategory[0]?.[0] ?? "Nothing yet"}</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${byCategory[0] ? Math.max(12, (byCategory[0][1] / Math.max(monthTotal, 1)) * 100) : 0}%` }} /></div>
          </section>

          <section className="glass-panel p-4" aria-label="Monthly budget">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent">
                  <WalletCards className="size-5" />
                </div>
                <div>
                  <p className="label-caps">Monthly budget</p>
                  <p className="text-xs text-muted-foreground">{monthLabel}</p>
                </div>
              </div>
              {budgetStatus && (
                <span className="rounded-md bg-accent-soft px-2 py-1 text-xs font-bold text-ink">
                  {Math.round(budgetStatus.percentUsed)}% used
                </span>
              )}
            </div>

            {debtEntriesQuery.isPending ? (
              <p className="mt-4 text-sm text-muted-foreground">Loading debt balances…</p>
            ) : debtEntriesQuery.isError ? (
              <p role="alert" className="mt-4 text-sm text-destructive">
                Could not load debt balances: {debtEntriesError}. Budget totals may be incomplete.
              </p>
            ) : budgetQuery.isPending ? (
              <p className="mt-4 text-sm text-muted-foreground">Checking your budget…</p>
            ) : budgetQuery.isError ? (
              <p role="status" className="mt-4 text-sm text-destructive">
                Couldn’t load your budget. Refresh and try again.
              </p>
            ) : budgetStatus ? (
              <div className="mt-4">
                <div className="flex items-end justify-between gap-2">
                  <p className="text-xs text-muted-foreground">
                    {budgetStatus.overBudget ? "Over this month" : "Remaining this month"}
                  </p>
                  <p className="font-display text-xl">
                    {inr(Math.abs(budgetStatus.remaining))}
                  </p>
                </div>
                <div
                  className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-label="Monthly budget used"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(budgetStatus.percentUsed)}
                >
                  <div
                    className="h-full rounded-full bg-primary transition-[width]"
                    style={{ width: `${budgetStatus.percentUsed}%` }}
                  />
                </div>
              </div>
            ) : (
              <p className="mt-4 text-sm text-muted-foreground">
                Set a monthly limit to see what you have left after each expense.
              </p>
            )}

            <form
              className="mt-4 space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (budgetInput.trim() && Number.isFinite(budgetNumber) && budgetNumber > 0) {
                  budgetMutation.mutate(budgetNumber);
                }
              }}
            >
              <label htmlFor="monthly-budget-input" className="label-caps">
                Monthly limit (₹)
              </label>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <input
                  id="monthly-budget-input"
                  aria-label="Monthly budget limit"
                  type="number"
                  min="1"
                  step="1"
                  inputMode="decimal"
                  value={budgetInput}
                  onChange={(event) => setBudgetInput(event.target.value)}
                  placeholder="e.g. 15000"
                  className="min-w-0 rounded-md bg-background px-3 py-2 text-sm ring-1 ring-border outline-none focus:ring-2 focus:ring-ring"
                />
                <Button
                  type="submit"
                  disabled={
                    budgetQuery.isPending ||
                    budgetMutation.isPending ||
                    !budgetInput.trim() ||
                    !Number.isFinite(budgetNumber) ||
                    budgetNumber <= 0
                  }
                >
                  {budgetMutation.isPending
                    ? "Saving…"
                    : monthlyBudgetLimit === null
                      ? "Set budget"
                      : "Update budget"}
                </Button>
              </div>
              {monthlyBudgetLimit !== null && !budgetQuery.isError && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-0 text-muted-foreground"
                  onClick={() => budgetMutation.mutate(null)}
                  disabled={budgetMutation.isPending}
                >
                  Remove budget
                </Button>
              )}
            </form>
          </section>

          <section id="capture" className="rounded-lg bg-ink p-4 text-paper shadow-lg">
            <div className="flex items-center gap-2"><Sparkles className="size-4 text-primary" /><h2 className="font-display text-sm">Tell Ledgerly what happened</h2></div>
            <form className="mt-3" onSubmit={(e) => { e.preventDefault(); if (input.trim()) parseMutation.mutate(input.trim()); }}>
              <textarea value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. Sam paid ₹600 for dinner" rows={2} className="w-full resize-none rounded-md bg-paper/10 px-3 py-3 text-sm text-paper outline-none ring-1 ring-paper/15 placeholder:text-paper/50 focus:ring-primary" />
              <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
                <Button type="submit" disabled={busy || !input.trim()} className="h-11 font-display">{parseMutation.isPending ? "Reading…" : "Parse expense"}</Button>
                <Button type="button" variant="ghost" size="icon" className="h-11 w-11 bg-paper/10 text-paper hover:bg-paper/20 hover:text-paper" onClick={() => setCameraOpen(true)} disabled={busy} title="Scan receipt"><Camera /><span className="sr-only">Scan receipt</span></Button>
              </div>
            </form>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) receiptMutation.mutate(file);
                e.target.value = "";
              }}
            />
            <ReceiptCamera
              open={cameraOpen}
              onOpenChange={setCameraOpen}
              onCapture={(file) => {
                setCameraOpen(false);
                receiptMutation.mutate(file);
              }}
              onChoosePhoto={() => {
                fileRef.current?.click();
                setCameraOpen(false);
              }}
            />
          </section>

          {draft && (
            <section className="glass-panel animate-rise p-5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm">Ready to save</h2>
                <span className="rounded-md bg-accent-soft px-2 py-1 text-xs font-bold">AI parsed</span>
              </div>
              {draft.roast && (
                <p className="mt-3 rounded-md bg-accent-soft p-3 text-sm font-semibold">
                  “{draft.roast}”
                </p>
              )}
              <div className="mt-4 grid grid-cols-2 gap-3">
                <label className="rounded-md bg-muted p-3">
                  <span className="label-caps">Amount</span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={draft.amount}
                    onChange={(event) =>
                      setDraft({ ...draft, amount: Number(event.target.value) || 0 })
                    }
                    className="mt-1 w-full bg-transparent font-mono text-xl font-bold outline-none"
                  />
                </label>
                <label className="rounded-md bg-muted p-3">
                  <span className="label-caps">Who paid this bill?</span>
                  <select
                    value={draft.payer_type}
                    onChange={(event) => {
                      const payerType = event.target.value as PayerType;
                      setDraft({
                        ...draft,
                        payer_type: payerType,
                        payer_name:
                          payerType === "me"
                            ? "You"
                            : payerType === "unknown"
                              ? null
                              : draft.payer_name === "You"
                                ? null
                                : draft.payer_name,
                      });
                    }}
                    className="mt-1 w-full bg-transparent text-sm font-bold outline-none"
                  >
                    <option value="unknown">Who paid this bill?</option>
                    <option value="me">Me</option>
                    <option value="other">Other person</option>
                  </select>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    Detected:{" "}
                    {(draft.detectedPayerType ?? draft.payer_type) === "me"
                      ? "Me"
                      : (draft.detectedPayerType ?? draft.payer_type) === "other"
                        ? draft.detectedPayerName === undefined
                          ? draft.payer_name || "Other person; name needed"
                          : draft.detectedPayerName || "Other person; name needed"
                        : "Not clear"}
                  </span>
                </label>
                {draft.payer_type === "other" && (
                  <label className="rounded-md bg-muted p-3">
                    <span className="label-caps">Payer name</span>
                    <input
                      value={draft.payer_name ?? ""}
                      onChange={(event) =>
                        setDraft({ ...draft, payer_name: event.target.value })
                      }
                      placeholder="Enter the person's name"
                      className="mt-1 w-full bg-transparent text-sm font-bold outline-none"
                    />
                  </label>
                )}
                <label className="rounded-md bg-muted p-3">
                  <span className="label-caps">Category</span>
                  <select
                    value={draft.category}
                    onChange={(event) => setDraft({ ...draft, category: event.target.value })}
                    className="mt-1 w-full bg-transparent text-sm font-bold outline-none"
                  >
                    {CATEGORIES.map((category) => <option key={category}>{category}</option>)}
                  </select>
                </label>
                <label className="rounded-md bg-muted p-3">
                  <span className="label-caps">Merchant</span>
                  <input
                    value={draft.merchant ?? ""}
                    onChange={(event) => setDraft({ ...draft, merchant: event.target.value })}
                    className="mt-1 w-full bg-transparent text-sm font-bold outline-none"
                  />
                </label>
                <label className="rounded-md bg-muted p-3">
                  <span className="label-caps">Bill date</span>
                  <input
                    type="date"
                    value={draft.date ?? ""}
                    onChange={(event) =>
                      setDraft({ ...draft, date: event.target.value || null })
                    }
                    className="mt-1 w-full bg-transparent text-sm outline-none"
                  />
                </label>
                <label className="rounded-md bg-muted p-3">
                  <span className="label-caps">Due date (optional)</span>
                  <input
                    type="date"
                    value={draft.dueDate ?? ""}
                    onChange={(event) =>
                      setDraft({ ...draft, dueDate: event.target.value || null })
                    }
                    className="mt-1 w-full bg-transparent text-sm outline-none"
                  />
                </label>
              </div>
              {draft.items.length > 0 && (
                <p className="mt-3 rounded-md bg-muted p-3 text-sm">
                  <span className="label-caps">Items</span>
                  <span className="mt-1 block">{draft.items.join(", ")}</span>
                </p>
              )}
              {draft.payer_type === "other" ? (
                <p className="mt-3 text-xs text-muted-foreground">
                  This bill will be recorded as one amount you owe the payer. It will not be split.
                </p>
              ) : draft.payer_type === "me" ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  {draftPeople.map((person, index) => (
                    <span
                      key={person + index}
                      className="flex items-center rounded-full bg-muted px-3 py-1 text-xs font-semibold"
                    >
                      {person}
                      {index > 0 && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="ml-1 size-5 rounded-full"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              participants: draft.participants.filter((_, i) => i !== index - 1),
                            })
                          }
                        >
                          ×
                        </Button>
                      )}
                    </span>
                  ))}
                  <Button
                    variant="outline"
                    size="sm"
                    className="rounded-full"
                    onClick={() => {
                      const name = window.prompt("Who else was in on this?");
                      if (name?.trim()) {
                        setDraft({ ...draft, participants: [...draft.participants, name.trim()] });
                      }
                    }}
                  >
                    <Plus /> Add
                  </Button>
                </div>
              ) : (
                <p className="mt-3 text-xs text-muted-foreground">
                  Select who paid before saving. The bill will not be split until the payer is
                  confirmed.
                </p>
              )}
              {debtEntriesQuery.isError && (
                <p role="alert" className="mt-3 text-xs text-destructive">
                  Could not load debt data: {debtEntriesError}. Apply the debt-tracking SQL
                  migration before saving.
                </p>
              )}
              <Button
                className="mt-4 h-11 w-full font-display"
                onClick={() => saveMutation.mutate(draft)}
                disabled={
                  saveMutation.isPending ||
                  budgetQuery.isPending ||
                  !canSaveDraft ||
                  draft.amount <= 0
                }
              >
                {saveMutation.isPending
                  ? "Saving…"
                  : draft.payer_type === "me"
                    ? `Save · ${inr(draftPayer?.splits[0]?.share ?? 0)} each`
                    : `Record ${inr(draft.amount)} owed`}
              </Button>
            </section>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border bg-card p-4"><ReceiptText className="size-5 text-accent" /><p className="mt-3 label-caps">Expenses</p><p className="font-display text-xl">{expenses.length}</p><p className="text-xs text-muted-foreground">logged this month</p></div>
            <div className="rounded-lg border bg-card p-4"><ChartNoAxesColumnIncreasing className="size-5 text-sky" /><p className="mt-3 label-caps">Average</p><p className="font-display text-xl">{inr(averageSpend)}</p><p className="text-xs text-muted-foreground">per expense</p></div>
          </div>

          <DebtCircle
            debtEntries={debtEntries}
            debtEntriesError={debtEntriesError}
            debtEntriesLoading={debtEntriesQuery.isPending}
            userId={session.user.id}
          />

          <section id="ledger" className="space-y-4">
            <div className="flex items-end justify-between"><div><p className="label-caps">Activity</p><h2 className="font-display text-lg">Recent expenses</h2></div><span className="text-xs text-muted-foreground">{expenses.length} total</span></div>
            {expenses.length === 0 ? <div className="rounded-lg border border-dashed bg-card p-8 text-center"><ReceiptText className="mx-auto size-8 text-muted-foreground" /><p className="mt-3 font-bold">Your ledger is empty</p><p className="text-sm text-muted-foreground">Try “spent 250 on lunch with Rahul”.</p></div> : grouped.map((group) => <div key={group.label}><p className="label-caps mb-2">{group.label}</p><div className="space-y-2">{group.rows.map((row) => { const others = splitsOf(row).filter((s) => s.person !== "You").map((s) => s.person); return <article key={row.id} className="flex items-center gap-3 rounded-lg border bg-card p-3 shadow-sm"><div className={`grid size-10 shrink-0 place-items-center rounded-md ${CATEGORY_TONE[row.category] ?? CATEGORY_TONE["Other"]}`}><span className="font-mono">{CATEGORY_GLYPH[row.category] ?? "▪"}</span></div><div className="min-w-0 flex-1"><p className="truncate font-bold">{row.merchant || row.note || row.category}</p><p className="truncate text-xs text-muted-foreground">{row.category}{others.length ? ` · with ${others.join(", ")}` : ""}</p>{row.roast && <p className="mt-1 truncate text-xs font-semibold text-accent">{row.roast}</p>}</div><p className="font-mono text-sm font-bold">{inr(getNetExpenseAmount(row, debtEntries))}</p></article>; })}</div></div>)}
          </section>
        </div>

        <nav className="fixed inset-x-0 bottom-0 z-20 mx-auto flex h-20 max-w-[460px] items-center justify-around border-t bg-card/95 px-3 backdrop-blur sm:bottom-5 sm:rounded-b-[1.5rem]" aria-label="Dashboard navigation">
          <Button variant="ghost" className="h-14 flex-col gap-1 text-accent" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}><Home /><span className="text-[10px]">Home</span></Button>
          <Button variant="ghost" className="h-14 flex-col gap-1" onClick={() => document.getElementById("ledger")?.scrollIntoView({ behavior: "smooth" })}><ReceiptText /><span className="text-[10px]">Ledger</span></Button>
          <Button size="icon" className="-mt-8 size-16 rounded-2xl shadow-lg ring-4 ring-card" onClick={() => document.getElementById("capture")?.scrollIntoView({ behavior: "smooth" })}><Plus className="size-7" /><span className="sr-only">Add expense</span></Button>
          <Button variant="ghost" className="h-14 flex-col gap-1" onClick={() => setCameraOpen(true)} disabled={busy}><Camera /><span className="text-[10px]">Scan</span></Button>
          <Button variant="ghost" className="h-14 flex-col gap-1" onClick={() => document.querySelector("section h2")?.scrollIntoView({ behavior: "smooth" })}><Users /><span className="text-[10px]">Debts</span></Button>
        </nav>
      </div>
    </main>
  );
}
