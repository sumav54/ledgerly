export type BudgetStatus = {
  remaining: number;
  overBudget: boolean;
  percentUsed: number;
};

export type BudgetExpenseEntry = {
  id: string;
  amount: number | string;
  paid_by: string;
};

export type BudgetDebtEntry = {
  expense_id: string | null;
  from_person: string;
  to_person: string;
  returned_amount: number | string;
  cash_returned_amount?: number | string;
};

export function getNetExpenseAmount(expense: BudgetExpenseEntry, debts: BudgetDebtEntry[]): number {
  const amount = Math.max(0, Number(expense.amount) || 0);
  const relatedDebts = debts.filter((debt) => debt.expense_id === expense.id);
  const returned = relatedDebts.reduce((sum, debt) => {
    const cashReturned = Number(debt.cash_returned_amount ?? debt.returned_amount) || 0;
    if (expense.paid_by === "You") {
      return debt.to_person === "You" && debt.from_person !== "You" ? sum + cashReturned : sum;
    }
    return debt.from_person === "You" && debt.to_person === expense.paid_by
      ? sum + cashReturned
      : sum;
  }, 0);

  return expense.paid_by === "You"
    ? Math.max(0, amount - returned)
    : Math.min(amount, Math.max(0, returned));
}

export function getBudgetStatus(
  monthSpend: number,
  monthlyLimit: number | null,
): BudgetStatus | null {
  if (monthlyLimit === null || !Number.isFinite(monthlyLimit) || monthlyLimit <= 0) return null;

  const safeSpend = Number.isFinite(monthSpend) ? Math.max(0, monthSpend) : 0;
  const remaining = monthlyLimit - safeSpend;

  return {
    remaining,
    overBudget: remaining < 0,
    percentUsed: Math.min(100, (safeSpend / monthlyLimit) * 100),
  };
}
