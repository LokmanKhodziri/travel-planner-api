import type { TripBudget, TripExpense } from "@prisma/client";

/** Prisma Decimal values serialize as strings; the web client expects numbers. */
export function serializeExpense(expense: TripExpense) {
  return { ...expense, amount: Number(expense.amount) };
}

export function serializeBudget(budget: TripBudget | null) {
  if (!budget) return null;
  return {
    ...budget,
    totalAmount:
      budget.totalAmount == null ? null : Number(budget.totalAmount),
  };
}
