import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import QRCode from "qrcode";
import { toast } from "sonner";
import { MessageCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  allocateDebtReturns,
  buildDebtGraphFromEntries,
  findDebtLoop,
  loopAmount,
  normalizeIndianPhone,
  nudgeText,
  overdueDebtEntries,
  remainingDebtAmount,
  upiLink,
  whatsappNudge,
  type DebtEntry,
  type DebtEdge,
} from "@/lib/debts";

type Contact = { id: string; name: string; upi_id: string | null; phone: string | null };

const inr = (n: number) =>
  "₹" + Math.round(n).toLocaleString("en-IN", { maximumFractionDigits: 0 });

function pointOn(index: number, total: number, radius: number) {
  const angle = (index / total) * Math.PI * 2 - Math.PI / 2;
  return { x: 130 + Math.cos(angle) * radius, y: 130 + Math.sin(angle) * radius };
}

export function DebtCircle({
  debtEntries,
  debtEntriesError,
  debtEntriesLoading,
  userId,
}: {
  debtEntries: DebtEntry[];
  debtEntriesError: string | null;
  debtEntriesLoading: boolean;
  userId: string;
}) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<DebtEdge | null>(null);
  const debtQueryKey = ["debt-entries", userId] as const;

  const contactsQuery = useQuery({
    queryKey: ["contacts", userId],
    queryFn: async () => {
      const { data, error } = await supabase.from("contacts").select("id, name, upi_id, phone");
      if (error) throw error;
      return (data ?? []) as Contact[];
    },
  });

  const edges = useMemo(() => buildDebtGraphFromEntries(debtEntries), [debtEntries]);
  const loop = useMemo(() => findDebtLoop(edges), [edges]);

  const returnMutation = useMutation({
    mutationFn: async (input: {
      allocations: { debt_id: string; amount: number }[];
      method: "return" | "loop";
    }) => {
      const { error } = await supabase.rpc("record_debt_returns", {
        p_returns: input.allocations,
        p_method: input.method,
      });
      if (error) throw error;
    },
    onMutate: async ({ allocations, method }) => {
      await queryClient.cancelQueries({ queryKey: debtQueryKey });
      const previous = queryClient.getQueryData<DebtEntry[]>(debtQueryKey);
      if (previous) {
        const amountById = new Map(
          allocations.map((allocation) => [allocation.debt_id, allocation.amount]),
        );
        queryClient.setQueryData<DebtEntry[]>(
          debtQueryKey,
          previous.map((entry) => {
            const amount = amountById.get(entry.id);
            if (amount === undefined) return entry;
            const returned = Number(entry.returned_amount) + amount;
            return {
              ...entry,
              cash_returned_amount:
                Number(entry.cash_returned_amount) + (method === "return" ? amount : 0),
              returned_amount: returned,
              remaining_amount: Math.max(0, Number(entry.total_amount) - returned),
              status: returned >= Number(entry.total_amount) ? "settled" : "pending",
            };
          }),
        );
      }
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(debtQueryKey, context.previous);
      toast.error(error instanceof Error ? error.message : "Could not record the return");
    },
    onSuccess: (_data, input) => {
      toast.success(input.method === "loop" ? "Debt loop settled" : "Money returned recorded");
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: debtQueryKey }),
  });

  const dueDateMutation = useMutation({
    mutationFn: async ({ id, dueDate }: { id: string; dueDate: string | null }) => {
      const { error } = await supabase
        .from("debt_entries")
        .update({ due_date: dueDate })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: debtQueryKey }),
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not save the due date"),
  });

  const saveContact = useMutation({
    mutationFn: async (contact: { name: string; upi_id: string | null; phone: string | null }) => {
      const { error } = await supabase
        .from("contacts")
        .upsert({ user_id: userId, ...contact }, { onConflict: "user_id,name" });
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["contacts", userId] });
      toast.success("Saved contact details");
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Could not save contact details"),
  });

  const openDebts = debtEntries.filter((entry) => remainingDebtAmount(entry) > 0);
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const overdue = overdueDebtEntries(openDebts, todayIso);
  const overdueTotal = overdue.reduce((sum, entry) => sum + remainingDebtAmount(entry), 0);

  const recordReturn = (entry: DebtEntry, amount: number) => {
    returnMutation.mutate({
      allocations: [{ debt_id: entry.id, amount }],
      method: "return",
    });
  };

  const clearLoop = () => {
    if (!loop) return;
    try {
      const amount = Math.round(loopAmount(loop) * 100) / 100;
      const allocations = loop.flatMap((edge) =>
        allocateDebtReturns(debtEntries, edge.from, edge.to, amount),
      );
      returnMutation.mutate({ allocations, method: "loop" });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not settle the debt loop");
    }
  };

  const people = useMemo(() => {
    const set = new Set<string>();
    for (const edge of edges) {
      set.add(edge.from);
      set.add(edge.to);
    }
    const list = [...set];
    return ["You", ...list.filter((person) => person !== "You")].filter(
      (person) => set.has(person) || person === "You",
    );
  }, [edges]);
  const loopKeys = new Set((loop ?? []).map((edge) => `${edge.from}->${edge.to}`));
  const selectedEdge = selected
    ? edges.find((edge) => edge.from === selected.from && edge.to === selected.to)
    : null;

  return (
    <section className="glass-panel p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-display text-sm font-bold tracking-tight">Debt loop</h2>
        <span className="label-caps">{openDebts.length} open debts</span>
      </div>
      {debtEntriesError && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          Could not load debt balances: {debtEntriesError}. Apply the debt-tracking SQL migration
          and try again.
        </p>
      )}

      {debtEntriesLoading ? (
        <p className="text-sm text-muted-foreground">Loading debt balances…</p>
      ) : openDebts.length === 0 ? (
        debtEntriesError ? null : (
          <p className="text-sm text-muted-foreground">
            All square. Split something to see the loop light up.
          </p>
        )
      ) : (
        <>
          <div className="flex justify-center">
            <svg viewBox="0 0 260 260" className="h-60 w-60">
              <defs>
                <marker
                  id="debt-arrow"
                  markerWidth="8"
                  markerHeight="8"
                  refX="7"
                  refY="4"
                  orient="auto"
                >
                  <path d="M0,0 L8,4 L0,8 z" className="fill-muted-foreground" />
                </marker>
                <marker
                  id="debt-arrow-hot"
                  markerWidth="8"
                  markerHeight="8"
                  refX="7"
                  refY="4"
                  orient="auto"
                >
                  <path d="M0,0 L8,4 L0,8 z" className="fill-accent" />
                </marker>
              </defs>
              {edges.map((edge) => {
                const a = pointOn(people.indexOf(edge.from), people.length, 88);
                const b = pointOn(people.indexOf(edge.to), people.length, 88);
                const hot = loopKeys.has(`${edge.from}->${edge.to}`);
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const len = Math.hypot(dx, dy) || 1;
                const pad = 26;
                return (
                  <line
                    key={`${edge.from}-${edge.to}`}
                    x1={a.x + (dx / len) * pad}
                    y1={a.y + (dy / len) * pad}
                    x2={b.x - (dx / len) * pad}
                    y2={b.y - (dy / len) * pad}
                    className={hot ? "stroke-accent" : "stroke-border"}
                    strokeWidth={hot ? 2.5 : 1.5}
                    markerEnd={`url(#${hot ? "debt-arrow-hot" : "debt-arrow"})`}
                  />
                );
              })}
              {people.map((person, index) => {
                const point = pointOn(index, people.length, 88);
                return (
                  <g key={person}>
                    <circle
                      cx={point.x}
                      cy={point.y}
                      r="22"
                      className={person === "You" ? "fill-primary" : "fill-card stroke-border"}
                    />
                    <text
                      x={point.x}
                      y={point.y + 4}
                      textAnchor="middle"
                      className={`text-[10px] font-semibold ${
                        person === "You" ? "fill-primary-foreground" : "fill-foreground"
                      }`}
                    >
                      {person.slice(0, 6)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {loop && (
            <div className="mt-2 rounded-2xl bg-accent-soft/60 p-4 ring-1 ring-accent/20">
              <p className="font-display text-sm font-semibold">
                Circular debt spotted: {loop.map((edge) => edge.from).join(" → ")} → {loop[0]!.from}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {inr(loopAmount(loop))} goes round in a circle. Clear it without anyone paying.
              </p>
              <button
                disabled={returnMutation.isPending}
                onClick={clearLoop}
                className="mt-3 w-full rounded-xl bg-primary px-4 py-2.5 font-display text-sm font-semibold text-primary-foreground disabled:opacity-50"
              >
                {returnMutation.isPending ? "Clearing…" : "Settle the loop"}
              </button>
            </div>
          )}

          <div className="mt-4 space-y-2">
            {edges.map((edge) => {
              const debtorContact = (contactsQuery.data ?? []).find(
                (contact) => contact.name === edge.from,
              );
              const phone = normalizeIndianPhone(debtorContact?.phone ?? null);
              const reminderMessage = `Hi ${edge.from}, ${inr(edge.amount)} is pending in Ledgerly. Please pay when possible. Thank you!`;
              const reminderUrl = phone ? whatsappNudge(phone, reminderMessage) : null;

              return (
                <div key={`${edge.from}-${edge.to}`} className="flex items-center gap-2">
                  <button
                    onClick={() =>
                      setSelected(
                        selected && selected.from === edge.from && selected.to === edge.to
                          ? null
                          : edge,
                      )
                    }
                    className="flex min-w-0 flex-1 items-center justify-between rounded-xl bg-card/60 px-4 py-3 text-left ring-1 ring-border"
                  >
                    <span className="truncate text-sm">
                      <span className="font-semibold">{edge.from}</span> owes{" "}
                      <span className="font-semibold">{edge.to}</span>
                    </span>
                    <span className="shrink-0 font-mono text-sm font-bold text-accent">
                      {inr(edge.amount)}
                    </span>
                  </button>
                  {edge.from !== "You" && edge.amount > 0 && (
                    <span
                      title={
                        phone ? `WhatsApp reminder for ${edge.from}` : "Add phone number first"
                      }
                    >
                      <button
                        type="button"
                        aria-label={`WhatsApp reminder for ${edge.from}`}
                        title={
                          phone ? `WhatsApp reminder for ${edge.from}` : "Add phone number first"
                        }
                        disabled={!phone}
                        onClick={() => {
                          if (reminderUrl) {
                            window.open(reminderUrl, "_blank", "noopener,noreferrer");
                          }
                        }}
                        className="grid size-10 shrink-0 place-items-center rounded-xl bg-green-100 text-green-700 transition-colors hover:bg-green-200 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <MessageCircle className="size-5" />
                      </button>
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {overdue.length > 0 && (
            <section className="mt-4 rounded-2xl bg-destructive/5 p-4 ring-1 ring-destructive/20">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold">Overdue</h3>
                <span className="font-mono text-sm font-bold text-destructive">
                  {inr(overdueTotal)}
                </span>
              </div>
              <ul className="mt-2 space-y-2">
                {overdue.map((entry) => (
                  <li key={entry.id} className="flex justify-between gap-2 text-xs">
                    <span>
                      {entry.from_person} owes {entry.to_person} · due {entry.due_date}
                    </span>
                    <span className="shrink-0 font-mono font-semibold">
                      {inr(remainingDebtAmount(entry))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="mt-4 space-y-2">
            <h3 className="font-display text-sm font-semibold">Individual debt entries</h3>
            {openDebts.length === 0 ? (
              <p className="text-xs text-muted-foreground">No outstanding debt entries.</p>
            ) : (
              openDebts.map((entry) => (
                <DebtEntryRow
                  key={entry.id}
                  entry={entry}
                  returning={returnMutation.isPending}
                  savingDueDate={dueDateMutation.isPending}
                  onReturn={recordReturn}
                  onSaveDueDate={(dueDate) => dueDateMutation.mutate({ id: entry.id, dueDate })}
                />
              ))
            )}
          </div>

          {selectedEdge && (
            <PayPanel
              edge={selectedEdge}
              contact={
                (contactsQuery.data ?? []).find((contact) => contact.name === selectedEdge.to) ??
                null
              }
              debtorContact={
                (contactsQuery.data ?? []).find((contact) => contact.name === selectedEdge.from) ??
                null
              }
              onSaveContact={(contact) => saveContact.mutate(contact)}
            />
          )}
        </>
      )}
    </section>
  );
}

function DebtEntryRow({
  entry,
  returning,
  savingDueDate,
  onReturn,
  onSaveDueDate,
}: {
  entry: DebtEntry;
  returning: boolean;
  savingDueDate: boolean;
  onReturn: (entry: DebtEntry, amount: number) => void;
  onSaveDueDate: (dueDate: string | null) => void;
}) {
  const [returnAmount, setReturnAmount] = useState("");
  const [dueDate, setDueDate] = useState(entry.due_date ?? "");
  const [returnError, setReturnError] = useState<string | null>(null);
  const remaining = remainingDebtAmount(entry);

  useEffect(() => {
    setDueDate(entry.due_date ?? "");
  }, [entry.due_date]);

  return (
    <article className="rounded-xl bg-card/60 p-3 ring-1 ring-border">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">
            {entry.from_person} owes {entry.to_person}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Returned {inr(Number(entry.returned_amount))} of {inr(Number(entry.total_amount))}
          </p>
        </div>
        <span className="font-mono text-sm font-bold">{inr(remaining)} remaining</span>
      </div>

      <form
        className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const rawAmount = Number(returnAmount);
          const amount = Math.round(rawAmount * 100) / 100;
          if (!Number.isFinite(amount) || amount <= 0 || amount > remaining) {
            setReturnError(`Enter an amount greater than zero and no more than ${inr(remaining)}.`);
            return;
          }
          if (Math.abs(rawAmount - amount) > Number.EPSILON) {
            setReturnError("Enter no more than two decimal places.");
            return;
          }
          setReturnError(null);
          onReturn(entry, amount);
          setReturnAmount("");
        }}
      >
        <input
          type="number"
          min="0.01"
          max={remaining}
          step="0.01"
          inputMode="decimal"
          value={returnAmount}
          onChange={(event) => {
            setReturnAmount(event.target.value);
            if (returnError) setReturnError(null);
          }}
          aria-label={`Money returned for ${entry.from_person} to ${entry.to_person}`}
          placeholder="Return amount"
          className="min-w-0 rounded-lg bg-background px-3 py-2 text-sm ring-1 ring-border outline-none focus:ring-2 focus:ring-ring"
        />
        <button
          type="submit"
          disabled={returning || !returnAmount}
          className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50"
        >
          Money Returned
        </button>
      </form>
      {returnError && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {returnError}
        </p>
      )}

      <form
        className="mt-3 flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onSaveDueDate(dueDate || null);
        }}
      >
        <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
          Due date
          <input
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
            className="min-w-0 flex-1 rounded-lg bg-background px-2 py-1.5 text-xs ring-1 ring-border"
          />
        </label>
        <button
          type="submit"
          disabled={savingDueDate || dueDate === (entry.due_date ?? "")}
          className="text-xs font-semibold text-accent disabled:opacity-50"
        >
          Save
        </button>
      </form>
    </article>
  );
}

function PayPanel({
  edge,
  contact,
  debtorContact,
  onSaveContact,
}: {
  edge: DebtEdge;
  contact: Contact | null;
  debtorContact: Contact | null;
  onSaveContact: (contact: { name: string; upi_id: string | null; phone: string | null }) => void;
}) {
  const youOwe = edge.from === "You";
  const counterpart = youOwe ? edge.to : edge.from;
  const counterpartContact = youOwe ? contact : debtorContact;
  const [upi, setUpi] = useState(counterpartContact?.upi_id ?? "");
  const [phone, setPhone] = useState(counterpartContact?.phone ?? "");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    setUpi(counterpartContact?.upi_id ?? "");
    setPhone(counterpartContact?.phone ?? "");
  }, [counterpartContact?.upi_id, counterpartContact?.phone]);

  const link = upi ? upiLink(upi, counterpart, edge.amount, "Ledgerly settle-up") : null;

  useEffect(() => {
    let alive = true;
    if (!link) {
      setQr(null);
      return;
    }
    QRCode.toDataURL(link, { margin: 1, width: 220 }).then((url) => {
      if (alive) setQr(url);
    });
    return () => {
      alive = false;
    };
  }, [link]);

  return (
    <div className="animate-rise mt-3 rounded-2xl bg-card/70 p-4 ring-1 ring-border">
      <p className="label-caps">{youOwe ? `Pay ${counterpart}` : `Nudge ${counterpart}`}</p>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <input
          value={upi}
          onChange={(event) => setUpi(event.target.value)}
          placeholder="sam@oksbi"
          className="rounded-xl bg-background/60 px-3 py-2 font-mono text-xs outline-none ring-1 ring-border"
        />
        <input
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          aria-label={`${counterpart}'s phone number`}
          aria-invalid={phoneError !== null}
          aria-describedby={phoneError ? "contact-phone-error" : undefined}
          value={phone}
          onChange={(event) => {
            setPhone(event.target.value);
            if (phoneError) setPhoneError(null);
          }}
          placeholder="+91 98765 43210"
          className="rounded-xl bg-background/60 px-3 py-2 font-mono text-xs outline-none ring-1 ring-border"
        />
      </div>
      {phoneError && (
        <p id="contact-phone-error" role="alert" className="mt-1 text-xs text-destructive">
          {phoneError}
        </p>
      )}
      <button
        onClick={() => {
          const normalizedPhone = normalizeIndianPhone(phone);
          if (phone.trim() && !normalizedPhone) {
            setPhoneError("Enter a valid Indian mobile number (10 digits, optionally with +91).");
            return;
          }
          setPhoneError(null);
          onSaveContact({
            name: counterpart,
            upi_id: upi.trim() || null,
            phone: normalizedPhone,
          });
        }}
        className="mt-2 text-xs font-semibold text-accent"
      >
        Save {counterpart}'s details
      </button>

      {youOwe && link && (
        <div className="mt-4 flex items-center gap-4">
          {qr && <img src={qr} alt={`UPI QR for ${counterpart}`} className="size-24 rounded-lg" />}
          <a
            href={link}
            className="flex-1 rounded-xl bg-primary px-4 py-3 text-center font-display text-sm font-semibold text-primary-foreground"
          >
            Pay {inr(edge.amount)} via UPI
          </a>
        </div>
      )}

      {!youOwe && (
        <a
          href={whatsappNudge(phone || null, nudgeText(counterpart, inr(edge.amount)))}
          target="_blank"
          rel="noreferrer"
          className="mt-3 block rounded-xl bg-accent-soft px-4 py-2.5 text-center font-display text-sm font-semibold text-accent"
        >
          Nudge on WhatsApp
        </a>
      )}
    </div>
  );
}
