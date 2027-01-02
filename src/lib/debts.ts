export type Split = { person: string; share: number };

export type DebtEdge = { from: string; to: string; amount: number };

export type LedgerEntry = {
  amount: number | string;
  paid_by: string;
  splits: unknown;
};

export type DebtEntry = {
  id: string;
  expense_id: string | null;
  from_person: string;
  to_person: string;
  total_amount: number | string;
  cash_returned_amount: number | string;
  returned_amount: number | string;
  remaining_amount: number | string;
  due_date: string | null;
  status: "pending" | "settled";
  created_at: string;
};

export type PayerType = "me" | "other" | "unknown";

export type DebtReturnAllocation = { debt_id: string; amount: number };

export function detectExplicitPayer(text: string): {
  payer_type: PayerType;
  payer_name: string | null;
} | null {
  if (/\b(?:i\s+paid|paid\s+by\s+me|my\s+payment)\b/i.test(text)) {
    return { payer_type: "me", payer_name: "You" };
  }

  if (/\b(?:he|she|they)\s+(?:paid|bought)\b/i.test(text)) {
    return { payer_type: "other", payer_name: null };
  }

  const namedPayer = text.match(/\b([A-Z][A-Za-z'-]*)\s+(?:paid|bought)\b/);
  if (namedPayer?.[1]) return { payer_type: "other", payer_name: namedPayer[1] };

  return null;
}

export type SettlementEntry = {
  from_person: string;
  to_person: string;
  amount: number | string;
};

const key = (a: string, b: string) => `${a}\u0000${b}`;

/** Net pairwise debts: each edge means `from` owes `to` that amount. */
export function buildDebtGraph(entries: LedgerEntry[], settlements: SettlementEntry[]): DebtEdge[] {
  const net = new Map<string, number>();

  const add = (from: string, to: string, amount: number) => {
    if (!from || !to || from === to || amount <= 0) return;
    const forward = net.get(key(from, to)) ?? 0;
    net.set(key(from, to), forward + amount);
  };

  for (const entry of entries) {
    const payer = entry.paid_by || "You";
    const splits = Array.isArray(entry.splits) ? (entry.splits as Split[]) : [];
    for (const split of splits) {
      add(split.person, payer, Number(split.share) || 0);
    }
  }

  for (const s of settlements) {
    add(s.to_person, s.from_person, Number(s.amount) || 0);
  }

  // Collapse A->B and B->A into a single net edge.
  const seen = new Set<string>();
  const edges: DebtEdge[] = [];
  for (const [k, value] of net) {
    if (seen.has(k)) continue;
    const parts = k.split("\u0000");
    const from = parts[0] ?? "";
    const to = parts[1] ?? "";
    const back = key(to, from);
    seen.add(k);
    seen.add(back);
    const amount = Math.round((value - (net.get(back) ?? 0)) * 100) / 100;
    if (amount > 0) edges.push({ from, to, amount });
    else if (amount < 0) edges.push({ from: to, to: from, amount: -amount });
  }

  return edges.sort((a, b) => b.amount - a.amount);
}

export function remainingDebtAmount(entry: Pick<DebtEntry, "total_amount" | "returned_amount">) {
  return Math.max(
    0,
    Math.round((Number(entry.total_amount) - Number(entry.returned_amount)) * 100) / 100,
  );
}

export function buildDebtGraphFromEntries(entries: DebtEntry[]): DebtEdge[] {
  const ledgerEntries = entries
    .map((entry) => {
      const remaining = remainingDebtAmount(entry);
      return {
        amount: remaining,
        paid_by: entry.to_person,
        splits: [{ person: entry.from_person, share: remaining }],
      };
    })
    .filter((entry) => entry.amount > 0);
  return buildDebtGraph(ledgerEntries, []);
}

export function buildExpenseSplits(
  amount: number,
  payerType: PayerType,
  payerName: string | null,
  participants: string[],
): { paidBy: string; splits: Split[] } | null {
  if (!Number.isFinite(amount) || amount <= 0 || payerType === "unknown") return null;

  const paidBy = payerType === "me" ? "You" : payerName?.trim();
  if (!paidBy || (payerType === "other" && paidBy.toLowerCase() === "you")) return null;

  const others = [
    ...new Set(
      participants.map((person) => person.trim()).filter((person) => person && person !== "You"),
    ),
  ];
  const people = payerType === "me" ? ["You", ...others] : ["You"];
  const totalCents = Math.round(amount * 100);
  const baseCents = Math.floor(totalCents / people.length);
  const extraCents = totalCents % people.length;

  return {
    paidBy,
    splits: people.map((person, index) => ({
      person,
      share: (baseCents + (index < extraCents ? 1 : 0)) / 100,
    })),
  };
}

export function allocateDebtReturns(
  entries: DebtEntry[],
  fromPerson: string,
  toPerson: string,
  amount: number,
): DebtReturnAllocation[] {
  let remainingCents = Math.round(amount * 100);
  if (!Number.isFinite(amount) || remainingCents <= 0) {
    throw new Error("Return amount must be greater than zero");
  }

  const allocations: DebtReturnAllocation[] = [];
  const matchingEntries = entries
    .filter((entry) => entry.from_person === fromPerson && entry.to_person === toPerson)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  for (const entry of matchingEntries) {
    const availableCents = Math.round(remainingDebtAmount(entry) * 100);
    const allocatedCents = Math.min(availableCents, remainingCents);
    if (allocatedCents > 0) {
      allocations.push({ debt_id: entry.id, amount: allocatedCents / 100 });
      remainingCents -= allocatedCents;
    }
    if (remainingCents === 0) break;
  }

  if (remainingCents > 0) {
    throw new Error("Return amount exceeds the remaining balance");
  }
  return allocations;
}

export function overdueDebtEntries(entries: DebtEntry[], today: string): DebtEntry[] {
  return entries.filter(
    (entry) => entry.due_date !== null && entry.due_date < today && remainingDebtAmount(entry) > 0,
  );
}

/** Finds one circular debt chain, e.g. You -> Sam -> Rahul -> You. */
export function findDebtLoop(edges: DebtEdge[]): DebtEdge[] | null {
  const out = new Map<string, DebtEdge[]>();
  for (const edge of edges) {
    const list = out.get(edge.from) ?? [];
    list.push(edge);
    out.set(edge.from, list);
  }

  const path: DebtEdge[] = [];
  const onPath = new Set<string>();
  const visited = new Set<string>();

  const walk = (node: string): DebtEdge[] | null => {
    if (onPath.has(node)) {
      const start = path.findIndex((e) => e.from === node);
      return start >= 0 ? path.slice(start) : null;
    }
    if (visited.has(node)) return null;
    visited.add(node);
    onPath.add(node);
    for (const edge of out.get(node) ?? []) {
      path.push(edge);
      const loop = walk(edge.to);
      if (loop) return loop;
      path.pop();
    }
    onPath.delete(node);
    return null;
  };

  for (const node of out.keys()) {
    const loop = walk(node);
    if (loop && loop.length >= 2) return loop;
  }
  return null;
}

export function loopAmount(loop: DebtEdge[]): number {
  return Math.min(...loop.map((e) => e.amount));
}

export function upiLink(upiId: string, name: string, amount: number, note: string) {
  const params = new URLSearchParams({
    pa: upiId,
    pn: name,
    am: amount.toFixed(2),
    cu: "INR",
    tn: note.slice(0, 40),
  });
  return `upi://pay?${params.toString()}`;
}

export function normalizeIndianPhone(phone: string | null): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  const nationalNumber =
    digits.length === 10
      ? digits
      : digits.length === 12 && digits.startsWith("91")
        ? digits.slice(2)
        : null;
  return nationalNumber && /^[6-9]\d{9}$/.test(nationalNumber) ? `91${nationalNumber}` : null;
}

export function whatsappNudge(phone: string | null, message: string) {
  const digits = normalizeIndianPhone(phone);
  return digits
    ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;
}

const NUDGES = [
  (who: string, amt: string) =>
    `Hi ${who}, ${amt} is still outstanding. Please settle it when convenient. Thank you.`,
  (who: string, amt: string) =>
    `Hello ${who}, a balance of ${amt} remains unpaid. Please send it when you can.`,
  (who: string, amt: string) =>
    `Hi ${who}, this is a friendly reminder that ${amt} is due. Thank you.`,
  (who: string, amt: string) =>
    `Hello ${who}, please remember to settle the outstanding ${amt} when possible.`,
];

export function nudgeText(who: string, amountLabel: string) {
  const pick = NUDGES[Math.floor(Math.random() * NUDGES.length)]!;
  return pick(who, amountLabel);
}
