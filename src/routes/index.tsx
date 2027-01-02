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
import { AiInsights, UpcomingPayments } from "@/components/Extras";
import { Overview } from "@/components/Overview";
import { PeriodFilter } from "@/components/PeriodFilter";
import { getRange, toKey, type Period } from "@/lib/period";
import { DebtCircle } from "@/components/DebtCircle";
import { Button } from "@/components/ui/button";
import { Bell, Camera, ChartNoAxesColumnIncreasing, Home, LogOut, Plus, ReceiptText, Sparkles, Users, WalletCards } from "lucide-react";
import { buildExpenseSplits, type DebtEntry, type PayerType } from "@/lib/debts";
import { AppLogo } from "@/components/AppLogo";
import { RecurringExpenses } from "@/components/RecurringExpenses";
import { ReceiptAttachment } from "@/components/ReceiptAttachment";
import { ReceiptViewer } from "@/components/ReceiptViewer";
import { uploadReceipt, removeReceipt } from "@/lib/receipts";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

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
  receipt_path: string | null;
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
  const [alertOpen, setAlertOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickAmount, setQuickAmount] = useState("");
  const [quickCategory, setQuickCategory] = useState("Other");
  const [quickNote, setQuickNote] = useState("");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptProgress, setReceiptProgress] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const openExpenseFromBottomScanRef = useRef(false);

  const [period, setPeriod] = useState<Period>(() => {
    const today = toKey(new Date());
    return { mode: "month", from: today, to: today };
  });
  const range = getRange(period);
  const monthRange = getRange({ mode: "month", from: toKey(new Date()), to: "" })!;
  const lastMonthDate = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1);
  const lastMonthRange = getRange({ mode: "month", from: toKey(lastMonthDate), to: "" })!;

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

  // Filtered in the database, paged so that totals are never truncated.
  const fetchExpenses = async ({ start, end }: { start: Date; end: Date }) => {
    const rows: ExpenseRow[] = [];
    for (;;) {
      const { data, error } = await supabase
        .from("expenses")
        .select("id, amount, category, merchant, note, items, due_date, splits, spent_at, source, paid_by, roast, receipt_path")
        .gte("spent_at", start.toISOString())
        .lt("spent_at", end.toISOString())
        .order("spent_at", { ascending: false })
        .order("id")
        .range(rows.length, rows.length + 499);
      if (error) {
        if (receiptPath) {
          try {
            await removeReceipt(receiptPath);
          } catch (cleanupError) {
            console.error("Could not remove uploaded receipt after expense insert failed", cleanupError);
          }
        }
        throw error;
      }
      if (!data?.length) return rows;
      rows.push(...(data as ExpenseRow[]));
    }
  };

  const expensesQuery = useQuery({
    queryKey: ["expenses", session?.user.id, range?.start.toISOString(), range?.end.toISOString()],
    enabled: !!session && !!range,
    queryFn: () => fetchExpenses(range!),
  });

  // The budget always tracks the current month, whatever period is on screen.
  const monthQuery = useQuery({
    queryKey: ["expenses", session?.user.id, "current-month", monthRange.start.toISOString()],
    enabled: !!session,
    queryFn: () => fetchExpenses(monthRange),
  });

  const lastMonthQuery = useQuery({
    queryKey: ["expenses", session?.user.id, "last-month", lastMonthRange.start.toISOString()],
    enabled: !!session,
    queryFn: () => fetchExpenses(lastMonthRange),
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
    onSuccess: (parsed) => {
      setDraft({
        ...parsed,
        detectedPayerType: parsed.payer_type,
        detectedPayerName: parsed.payer_name,
      });
    },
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
    onSuccess: (parsed, file) => {
      setDraft({
        ...parsed,
        detectedPayerType: parsed.payer_type,
        detectedPayerName: parsed.payer_name,
      });
      setReceiptFile(file);
      if (openExpenseFromBottomScanRef.current) {
        openExpenseFromBottomScanRef.current = false;
        window.setTimeout(() => {
          document.getElementById("add-expense-form")?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          });
        }, 0);
      }
    },
    onError: (error) =>
      {
        openExpenseFromBottomScanRef.current = false;
        toast.error(error instanceof Error ? error.message : "Could not read that receipt");
      },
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
      const expenseId = crypto.randomUUID();
      let receiptPath: string | null = null;
      if (receiptFile) {
        try {
          receiptPath = await uploadReceipt(session.user.id, expenseId, receiptFile, setReceiptProgress);
        } catch (error) {
          console.error("Could not upload receipt", error);
          throw new Error(error instanceof Error ? error.message : "Could not upload receipt");
        }
      }
      const { error } = await supabase.from("expenses").insert({
        id: expenseId,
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
        receipt_path: receiptPath,
        ...(spentAt ? { spent_at: spentAt } : {}),
      });

      if (error) throw error;
    },
    onSuccess: (_data, savedExpense) => {
      setDraft(null);
      setInput("");
      setReceiptFile(null);
      setReceiptProgress(0);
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
    onError: (error) => {
      setReceiptProgress(0);
      toast.error(error instanceof Error ? error.message : "Could not save that");
    },
  });

  const quickMutation = useMutation({
    mutationFn: async () => {
      if (!session) throw new Error("Not signed in");
      const amount = Number(quickAmount);
      if (!amount) throw new Error("Enter an amount");
      const { error } = await supabase.from("expenses").insert({
        user_id: session.user.id,
        amount,
        category: quickCategory,
        merchant: quickNote.trim() || null,
        note: quickNote.trim() || null,
        source: "text",
        raw_input: "Quick add",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setQuickOpen(false);
      setQuickAmount("");
      setQuickNote("");
      queryClient.invalidateQueries({ queryKey: ["expenses"] });
      toast.success("Expense added");
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Could not add expense"),
  });

  const expenses = useMemo(() => expensesQuery.data ?? [], [expensesQuery.data]);
  const debtEntries = useMemo(() => debtEntriesQuery.data ?? [], [debtEntriesQuery.data]);
  const debtEntriesError = debtEntriesQuery.error?.message ?? null;

  const { periodTotal, monthTotal, byCategory, grouped } = useMemo(() => {
    const netAmount = (expense: ExpenseRow) => getNetExpenseAmount(expense, debtEntries);
    const periodTotal = expenses.reduce((sum, expense) => sum + netAmount(expense), 0);
    const monthTotal = (monthQuery.data ?? []).reduce((sum, expense) => sum + netAmount(expense), 0);

    const catMap = new Map<string, number>();
    for (const e of expenses) {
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

    return { periodTotal, monthTotal, byCategory, grouped };
  }, [debtEntries, expenses, monthQuery.data]);

  const lastMonthTotal = useMemo(
    () => (lastMonthQuery.data ?? []).reduce((sum, expense) => sum + getNetExpenseAmount(expense, debtEntries), 0),
    [lastMonthQuery.data, debtEntries],
  );
  const monthlyComparison = lastMonthTotal > 0 ? Math.round(((monthTotal - lastMonthTotal) / lastMonthTotal) * 100) : null;
  const monthlyBudgetLimit = budgetQuery.data ?? null;
  const budgetStatus = debtEntriesQuery.isSuccess && monthQuery.isSuccess
    ? getBudgetStatus(monthTotal, monthlyBudgetLimit)
    : null;

  const alertItems = useMemo(() => {
    const items: string[] = [];
    if (budgetStatus?.percentUsed >= 80 && budgetStatus.percentUsed < 100) items.push(`Budget is ${Math.round(budgetStatus.percentUsed)}% used`);
    if (budgetStatus?.percentUsed >= 100) items.push(`Budget exceeded by ${inr(Math.abs(budgetStatus.remaining))}`);
    const today = toKey(new Date());
    for (const debt of debtEntries) {
      if (!debt.due_date || debt.status === "settled") continue;
      if (debt.due_date.slice(0, 10) === today) items.push(`Debt payment due today: ${debt.from_person} → ${debt.to_person}`);
      else if (debt.due_date.slice(0, 10) < today) items.push(`Overdue debt payment: ${debt.from_person} → ${debt.to_person}`);
    }
    return items;
  }, [budgetStatus, debtEntries]);

  const maxCategory = byCategory[0]?.[1] ?? 1;
  const monthLabel = new Date().toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const busy = parseMutation.isPending || receiptMutation.isPending;
  const budgetNumber = Number(budgetInput);

  if (!authReady || !session) {
    return (
      <div className="grid min-h-screen place-items-center bg-background">
        <p className="label-caps">Loading your ledger…</p>
      </div>
    );
  }

  const profileName = String(
    session.user.user_metadata?.full_name ??
      session.user.user_metadata?.name ??
      session.user.email ??
      "User",
  );
  const profileEmail = session.user.email ?? "No email";
  const avatarUrl =
    typeof session.user.user_metadata?.avatar_url === "string"
      ? session.user.user_metadata.avatar_url
      : null;
  const initials = profileName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "U";
  const draftPeople = draft ? ["You", ...draft.participants] : [];
  const draftPayer = draft
    ? buildExpenseSplits(draft.amount, draft.payer_type, draft.payer_name, draft.participants)
    : null;
  const canSaveDraft = Boolean(draft && draftPayer && debtEntriesQuery.isSuccess);

  const averageSpend = expenses.length ? periodTotal / expenses.length : 0;
  const periodLabel = range
    ? `${range.start.toLocaleDateString("en-IN", { dateStyle: "medium" })} – ${new Date(range.end.getTime() - 1).toLocaleDateString("en-IN", { dateStyle: "medium" })}`
    : "Choose a valid date range";

  return (
    <main className="min-h-screen bg-background text-foreground">
      <aside className="fixed inset-y-0 left-0 hidden w-56 flex-col gap-1 bg-ink p-4 text-paper lg:flex">
        <a href="/" className="mb-4 flex items-center gap-3">
          <AppLogo className="size-9" />
          <p className="font-display text-xl">Ledgerly</p>
        </a>
        {[["overview", "Dashboard"], ["capture", "Add expense"], ["budget", "Budget"], ["ledger", "Expense ledger"], ["upcoming", "Upcoming payments"], ["insights", "AI insights"], ["shared", "Shared expenses"]].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="rounded-lg px-3 py-2 text-sm hover:bg-primary hover:text-primary-foreground">{label}</a>
        ))}
        <a
          href="/profile"
          className="mt-auto rounded-lg border border-paper/15 p-3 text-xs hover:bg-paper/10"
        >
          <span className="block label-caps text-paper/60">Profile portfolio</span>
          <span className="mt-1 block truncate text-paper">{session.user.email}</span>
        </a>
      </aside>
      <div className="lg:pl-56">
        <header className="relative bg-ink p-4 text-paper md:p-6">
          <nav aria-label="Sections" className="mb-4 flex gap-2 overflow-x-auto text-sm lg:hidden">
            {[["overview", "Dashboard"], ["capture", "Add expense"], ["budget", "Budget"], ["ledger", "Ledger"], ["upcoming", "Upcoming"], ["insights", "AI insights"], ["shared", "Shared"]].map(([id, label]) => (
              <a key={id} href={`#${id}`} className="shrink-0 rounded-full border border-paper/30 px-3 py-1">{label}</a>
            ))}
          </nav>
          <div className="flex items-start justify-between gap-2 sm:gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <AppLogo className="hidden size-11 min-[360px]:block lg:hidden" />
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-widest text-paper/70">Ledgerly</p>
                <h1 className="truncate font-display text-3xl">Dashboard</h1>
                <p className="truncate text-sm text-paper/70">{periodLabel}</p>
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <button type="button" aria-label="Alerts" onClick={() => setAlertOpen((open) => !open)} className="relative grid size-10 place-items-center rounded-md border border-paper/30">
                <Bell className="size-5" />
                {alertItems.length > 0 && <span className="absolute -right-2 -top-2 grid size-5 place-items-center rounded-full bg-destructive text-[10px] font-bold text-white">{alertItems.length}</span>}
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label="Open profile menu" className="rounded-full ring-2 ring-paper/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                    <Avatar className="size-10">
                      {avatarUrl && <AvatarImage src={avatarUrl} alt={profileName} className="object-cover" />}
                      <AvatarFallback className="bg-primary text-sm font-bold text-primary-foreground">{initials}</AvatarFallback>
                    </Avatar>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel>
                    <p className="truncate font-semibold">{profileName}</p>
                    <p className="truncate text-xs font-normal text-muted-foreground">{profileEmail}</p>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <a href="/profile">Edit profile</a>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="text-destructive focus:bg-destructive/10 focus:text-destructive"
                    onSelect={() => {
                      void (async () => {
                        await supabase.auth.signOut();
                        navigate({ to: "/auth" });
                      })();
                    }}
                  >
                    <LogOut /> Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          {alertOpen && <div className="mt-3 w-full rounded-xl border bg-card p-3 text-foreground shadow-xl">{alertItems.length ? alertItems.map((item) => <p key={item} className="border-b py-2 text-sm last:border-0">{item}</p>) : <p className="text-sm text-muted-foreground">No budget or debt alerts.</p>}</div>}
          <PeriodFilter value={period} onChange={setPeriod} />
        </header>

        <div className="mx-auto max-w-5xl space-y-4 p-4 pb-28 md:p-6">
          {range && expensesQuery.isSuccess && debtEntriesQuery.isSuccess && (
            <Overview
              range={range}
              budget={budgetStatus}
              comparison={monthlyComparison}
              userId={session.user.id}
              onDeleted={(id) => {
                queryClient.setQueriesData<ExpenseRow[]>(
                  { queryKey: ["expenses"] },
                  (cached) => cached?.filter((expense) => expense.id !== id),
                );
              }}
              expenses={expenses.map((e) => ({ id: e.id, title: e.merchant || e.note || e.category, category: e.category, date: e.spent_at, amount: getNetExpenseAmount(e, debtEntries), gross: Number(e.amount), locked: (Array.isArray(e.splits) && e.splits.length > 0) || debtEntries.some((d) => d.expense_id === e.id), receipt_path: e.receipt_path }))}
            />
          )}
          <RecurringExpenses userId={session.user.id} />
          {debtEntriesQuery.isSuccess && <UpcomingPayments entries={debtEntries} />}
          {expensesQuery.isSuccess && debtEntriesQuery.isSuccess && (
            <AiInsights key={periodLabel} period={periodLabel} count={expenses.length} categories={byCategory.map(([name, total]) => ({ name, total }))} />
          )}
          <section id="budget" className="glass-panel p-4" aria-label="Monthly budget">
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
              onOpenChange={(open) => {
                setCameraOpen(open);
                if (!open) openExpenseFromBottomScanRef.current = false;
              }}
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
            <section id="add-expense-form" className="glass-panel animate-rise p-5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm">Add expense</h2>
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
              <div className="mt-4">
                <ReceiptAttachment file={receiptFile} onFile={setReceiptFile} />
                {saveMutation.isPending && receiptProgress > 0 && <p className="mt-2 text-xs">Uploading receipt… {receiptProgress}%</p>}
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
            <div className="rounded-lg border bg-card p-4"><ReceiptText className="size-5 text-accent" /><p className="mt-3 label-caps">Expenses</p><p className="font-display text-xl">{expenses.length}</p><p className="text-xs text-muted-foreground">in this period</p></div>
            <div className="rounded-lg border bg-card p-4"><ChartNoAxesColumnIncreasing className="size-5 text-sky" /><p className="mt-3 label-caps">Average</p><p className="font-display text-xl">{inr(averageSpend)}</p><p className="text-xs text-muted-foreground">per expense</p></div>
          </div>

          <div id="shared">
          <DebtCircle
            debtEntries={debtEntries}
            debtEntriesError={debtEntriesError}
            debtEntriesLoading={debtEntriesQuery.isPending}
            userId={session.user.id}
          />
          </div>

          <section id="ledger" className="space-y-4">
            <div className="flex items-end justify-between"><div><p className="label-caps">Activity</p><h2 className="font-display text-lg">Expenses in period</h2></div><span className="text-xs text-muted-foreground">{expenses.length} total</span></div>
            {expensesQuery.isError ? <p role="alert" className="text-sm text-destructive">Could not load expenses. Refresh and try again.</p> : expensesQuery.isFetching && !expenses.length ? <p className="text-sm text-muted-foreground">Loading…</p> : expenses.length === 0 ? <div className="rounded-lg border border-dashed bg-card p-8 text-center"><ReceiptText className="mx-auto size-8 text-muted-foreground" /><p className="mt-3 font-bold">No expenses in this period</p><p className="text-sm text-muted-foreground">Try “spent 250 on lunch with Rahul”.</p></div> : grouped.map((group) => <div key={group.label}><p className="label-caps mb-2">{group.label}</p><div className="space-y-2">{group.rows.map((row) => { const others = splitsOf(row).filter((s) => s.person !== "You").map((s) => s.person); return <article key={row.id} className="flex items-center gap-3 rounded-lg border bg-card p-3 shadow-sm"><div className={`grid size-10 shrink-0 place-items-center rounded-md ${CATEGORY_TONE[row.category] ?? CATEGORY_TONE["Other"]}`}><span className="font-mono">{CATEGORY_GLYPH[row.category] ?? "▪"}</span></div><div className="min-w-0 flex-1"><p className="truncate font-bold">{row.merchant || row.note || row.category}</p><p className="truncate text-xs text-muted-foreground">{row.category}{others.length ? ` · with ${others.join(", ")}` : ""}</p>{row.roast && <p className="mt-1 truncate text-xs font-semibold text-accent">{row.roast}</p>}</div>{row.receipt_path && <ReceiptViewer path={row.receipt_path} title={row.merchant || row.note || row.category} />}<p className="font-mono text-sm font-bold">{inr(getNetExpenseAmount(row, debtEntries))}</p></article>; })}</div></div>)}
          </section>
        </div>

        <nav className="fixed inset-x-0 bottom-0 z-20 flex h-20 lg:hidden items-center justify-around border-t bg-card/95 px-3 backdrop-blur" aria-label="Dashboard navigation">
          <Button variant="ghost" className="h-14 flex-col gap-1 text-accent" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}><Home /><span className="text-[10px]">Home</span></Button>
          <Button variant="ghost" className="h-14 flex-col gap-1" onClick={() => document.getElementById("ledger")?.scrollIntoView({ behavior: "smooth" })}><ReceiptText /><span className="text-[10px]">Ledger</span></Button>
          <Button size="icon" className="-mt-8 size-16 rounded-2xl shadow-lg ring-4 ring-card" onClick={() => setQuickOpen(true)}><Plus className="size-7" /><span className="sr-only">Quick add expense</span></Button>
          <Button variant="ghost" className="h-14 flex-col gap-1" onClick={() => { openExpenseFromBottomScanRef.current = true; setCameraOpen(true); }} disabled={busy}><Camera /><span className="text-[10px]">Scan</span></Button>
          <Button variant="ghost" className="h-14 flex-col gap-1" onClick={() => document.getElementById("shared")?.scrollIntoView({ behavior: "smooth" })}><Users /><span className="text-[10px]">Debts</span></Button>
        </nav>
      </div>
      {quickOpen && (
        <div className="fixed inset-0 z-50 grid place-items-end bg-ink/50 p-4 sm:place-items-center" onClick={() => setQuickOpen(false)}>
          <div className="w-full max-w-md rounded-2xl bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="font-display text-xl">Quick add</h2>
            <input autoFocus value={quickAmount} onChange={(e) => setQuickAmount(e.target.value)} type="number" min="0.01" placeholder="Amount first" className="mt-4 w-full rounded-xl border bg-background px-4 py-4 text-2xl font-semibold" />
            <div className="mt-3 flex flex-wrap gap-2">{CATEGORIES.map((name) => <button key={name} type="button" onClick={() => setQuickCategory(name)} className={`rounded-lg border px-3 py-2 text-sm ${quickCategory === name ? "bg-primary text-primary-foreground" : ""}`}>{CATEGORY_GLYPH[name] ?? "▪"} {name}</button>)}</div>
            <input value={quickNote} onChange={(e) => setQuickNote(e.target.value)} placeholder="Name / note (optional)" className="mt-3 w-full rounded-xl border bg-background px-3 py-3 text-sm" />
            <button disabled={quickMutation.isPending} onClick={() => quickMutation.mutate()} className="mt-4 w-full rounded-xl bg-primary py-3 font-display font-semibold text-primary-foreground">{quickMutation.isPending ? "Saving…" : "Save expense"}</button>
          </div>
        </div>
      )}
    </main>
  );
}
