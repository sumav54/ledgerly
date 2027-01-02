import { describe, expect, test } from "bun:test";
import {
  allocateDebtReturns,
  buildDebtGraphFromEntries,
  buildExpenseSplits,
  detectExplicitPayer,
  normalizeIndianPhone,
  overdueDebtEntries,
  remainingDebtAmount,
  whatsappNudge,
  type DebtEntry,
} from "../src/lib/debts";

const debt = (overrides: Partial<DebtEntry> = {}): DebtEntry => ({
  id: "debt-1",
  expense_id: "expense-1",
  from_person: "Rahul",
  to_person: "You",
  total_amount: 1000,
  cash_returned_amount: 0,
  returned_amount: 0,
  remaining_amount: 1000,
  due_date: "2026-12-01",
  status: "pending",
  created_at: "2026-11-01T00:00:00.000Z",
  ...overrides,
});

describe("payer-based bill splitting", () => {
  test("detects explicit self, pronoun, and named payers", () => {
    expect(detectExplicitPayer("I paid 900 for dinner")).toEqual({
      payer_type: "me",
      payer_name: "You",
    });
    expect(detectExplicitPayer("She bought groceries 900")).toEqual({
      payer_type: "other",
      payer_name: null,
    });
    expect(detectExplicitPayer("Rahul paid 1000")).toEqual({
      payer_type: "other",
      payer_name: "Rahul",
    });
    expect(detectExplicitPayer("Lunch with Rahul cost 900")).toBeNull();
  });

  test("splits a bill paid by the user among the user and selected people", () => {
    expect(buildExpenseSplits(900, "me", null, ["Rahul", "Priya"])).toEqual({
      paidBy: "You",
      splits: [
        { person: "You", share: 300 },
        { person: "Rahul", share: 300 },
        { person: "Priya", share: 300 },
      ],
    });
  });

  test("records the full amount as owed to another payer without splitting", () => {
    expect(buildExpenseSplits(900, "other", "Maya", ["Rahul", "Priya"])).toEqual({
      paidBy: "Maya",
      splits: [{ person: "You", share: 900 }],
    });
  });

  test("does not permit saving until the payer is known", () => {
    expect(buildExpenseSplits(900, "unknown", null, ["Rahul"])).toBeNull();
    expect(buildExpenseSplits(900, "other", null, ["Rahul"])).toBeNull();
  });
});

describe("debt returns and overdue balances", () => {
  test("keeps partial returns on the debt and settles it at zero", () => {
    const partiallyReturned = debt({ returned_amount: 400, remaining_amount: 600 });
    expect(remainingDebtAmount(partiallyReturned)).toBe(600);
    expect(buildDebtGraphFromEntries([partiallyReturned])).toEqual([
      { from: "Rahul", to: "You", amount: 600 },
    ]);
    expect(allocateDebtReturns([partiallyReturned], "Rahul", "You", 600)).toEqual([
      { debt_id: "debt-1", amount: 600 },
    ]);
    expect(remainingDebtAmount({ total_amount: 1000, returned_amount: 1000 })).toBe(0);
    expect(
      buildDebtGraphFromEntries([
        debt({ returned_amount: 1000, remaining_amount: 0, status: "settled" }),
      ]),
    ).toEqual([]);
  });

  test("includes only overdue debts with a positive remaining balance", () => {
    expect(
      overdueDebtEntries(
        [
          debt({ returned_amount: 400, remaining_amount: 600 }),
          debt({ id: "settled", returned_amount: 1000, remaining_amount: 0 }),
          debt({ id: "not-due", due_date: "2026-12-25" }),
          debt({ id: "no-date", due_date: null }),
        ],
        "2026-12-24",
      ).map((entry) => entry.id),
    ).toEqual(["debt-1"]);
  });

  test("rejects returns above the remaining balance", () => {
    expect(() => allocateDebtReturns([debt()], "Rahul", "You", 1001)).toThrow(
      "Return amount exceeds the remaining balance",
    );
  });
});

describe("Indian WhatsApp phone numbers", () => {
  test("removes formatting and adds the country code to ten-digit numbers", () => {
    expect(normalizeIndianPhone("98765 43210")).toBe("919876543210");
  });

  test("keeps an existing Indian country code and rejects invalid numbers", () => {
    expect(normalizeIndianPhone("+91 98765 43210")).toBe("919876543210");
    expect(normalizeIndianPhone("12345")).toBeNull();
    expect(normalizeIndianPhone("1234567890")).toBeNull();
    expect(normalizeIndianPhone(null)).toBeNull();
  });

  test("builds an encoded WhatsApp reminder URL for the normalized number", () => {
    const message = "Hi Rahul, ₹500 is pending in Ledgerly. Please pay when possible. Thank you!";
    expect(whatsappNudge("98765 43210", message)).toBe(
      `https://wa.me/919876543210?text=${encodeURIComponent(message)}`,
    );
  });
});
