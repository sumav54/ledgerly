import { describe, expect, test } from "bun:test";
import { getBudgetStatus, getNetExpenseAmount } from "../src/lib/budget";

describe("monthly budget alerts", () => {
  test("reports the amount left after spending within the limit", () => {
    expect(getBudgetStatus(600, 1000)).toEqual({
      remaining: 400,
      overBudget: false,
      percentUsed: 60,
    });
  });

  test("reports overspending instead of a positive remaining amount", () => {
    expect(getBudgetStatus(1100, 1000)).toEqual({
      remaining: -100,
      overBudget: true,
      percentUsed: 100,
    });
  });

  test("does not report a remaining balance until a budget is set", () => {
    expect(getBudgetStatus(600, null)).toBeNull();
  });

  test("subtracts repayments received from expenses the user paid", () => {
    expect(
      getNetExpenseAmount({ id: "expense-1", amount: 900, paid_by: "You" }, [
        {
          expense_id: "expense-1",
          from_person: "Rahul",
          to_person: "You",
          returned_amount: 400,
          cash_returned_amount: 400,
        },
      ]),
    ).toBe(500);
  });

  test("counts only amounts the user has repaid when someone else paid", () => {
    const expense = { id: "expense-2", amount: 900, paid_by: "Maya" };
    const debt = {
      expense_id: "expense-2",
      from_person: "You",
      to_person: "Maya",
      returned_amount: 400,
      cash_returned_amount: 400,
    };
    expect(getNetExpenseAmount(expense, [])).toBe(0);
    expect(getNetExpenseAmount(expense, [debt])).toBe(400);
  });

  test("does not treat a non-cash debt-loop settlement as money returned", () => {
    expect(
      getNetExpenseAmount({ id: "expense-1", amount: 900, paid_by: "You" }, [
        {
          expense_id: "expense-1",
          from_person: "Rahul",
          to_person: "You",
          returned_amount: 400,
          cash_returned_amount: 0,
        },
      ]),
    ).toBe(900);
  });
});
