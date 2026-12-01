import { Router } from "express";
import { ExpenseCategory } from "@prisma/client";
import { requireAuth, type AuthRequest } from "../middleware/auth.js";
import { prisma } from "../lib/prisma.js";
import { serializeExpense } from "../lib/serializers.js";
import { recordTripEvent } from "../lib/trip-events.js";
import {
  createExpenseSchema,
  parseBody,
  updateExpenseSchema,
} from "../lib/validation.js";
import { EDIT_ROLES, READ_ROLES, getTripForRole, tripMemberFilter } from "../lib/trip-access.js";

const router = Router({ mergeParams: true });

router.use(requireAuth);

// GET /api/trips/:tripId/expenses
router.get("/", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const trip = await getTripForRole(tripId, req.user!.id, READ_ROLES);
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    const expenses = await prisma.tripExpense.findMany({
      where: { tripId },
      orderBy: [{ expenseDate: "desc" }, { createAt: "desc" }],
    });
    res.json(expenses.map(serializeExpense));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to fetch expenses" });
  }
});

// POST /api/trips/:tripId/expenses
router.post("/", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const body = parseBody(createExpenseSchema, req, res);
    if (!body) return;

    const {
      title,
      amount,
      currency,
      category,
      expenseDate,
      notes,
      activityId,
      paidBy,
      splitBetween,
    } = body;

    const trip = await getTripForRole(tripId, req.user!.id, EDIT_ROLES);
    if (!trip) {
      res.status(404).json({ error: "Trip not found" });
      return;
    }

    if (body.clientId) {
      const existing = await prisma.tripExpense.findUnique({
        where: { clientId: body.clientId },
      });
      if (existing) {
        if (existing.tripId !== tripId) {
          res.status(409).json({ error: "Client id already used" });
          return;
        }
        res.json(serializeExpense(existing));
        return;
      }
    }

    if (activityId) {
      const activity = await prisma.itineraryActivity.findFirst({
        where: { id: activityId, tripId },
      });
      if (!activity) {
        res.status(400).json({ error: "Linked activity not found on this trip" });
        return;
      }
    }

    const expense = await prisma.tripExpense.create({
      data: {
        title,
        amount,
        currency: currency ?? "MYR",
        category: category ?? ExpenseCategory.OTHER,
        expenseDate,
        notes: notes ?? null,
        tripId,
        activityId: activityId || null,
        paidBy: paidBy ?? null,
        splitBetween: splitBetween ?? [],
        clientId: body.clientId ?? null,
      },
    });

    void recordTripEvent({
      tripId,
      actorId: req.user!.id,
      type: "EXPENSE_ADDED",
      metadata: {
        title: expense.title,
        amount: Number(expense.amount),
        currency: expense.currency,
      },
    });

    res.status(201).json(serializeExpense(expense));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to create expense" });
  }
});

// PATCH /api/trips/:tripId/expenses/:expenseId
router.patch("/:expenseId", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const expenseId = req.params.expenseId as string;
    const body = parseBody(updateExpenseSchema, req, res);
    if (!body) return;

    const existing = await prisma.tripExpense.findFirst({
      where: { id: expenseId, tripId, trip: tripMemberFilter(req.user!.id, [...EDIT_ROLES]) },
    });
    if (!existing) {
      res.status(404).json({ error: "Expense not found" });
      return;
    }

    if (body.activityId) {
      const activity = await prisma.itineraryActivity.findFirst({
        where: { id: body.activityId, tripId },
      });
      if (!activity) {
        res.status(400).json({ error: "Linked activity not found on this trip" });
        return;
      }
    }

    const expense = await prisma.tripExpense.update({
      where: { id: expenseId },
      data: {
        title: body.title ?? existing.title,
        amount: body.amount ?? existing.amount,
        currency: body.currency ?? existing.currency,
        category: body.category ?? existing.category,
        expenseDate: body.expenseDate ?? existing.expenseDate,
        notes: body.notes !== undefined ? body.notes : existing.notes,
        activityId:
          body.activityId === undefined
            ? existing.activityId
            : body.activityId || null,
        paidBy:
          body.paidBy === undefined ? existing.paidBy : body.paidBy || null,
        splitBetween:
          body.splitBetween === undefined
            ? existing.splitBetween
            : body.splitBetween,
      },
    });

    res.json(serializeExpense(expense));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to update expense" });
  }
});

// DELETE /api/trips/:tripId/expenses/:expenseId
router.delete("/:expenseId", async (req: AuthRequest, res) => {
  try {
    const tripId = req.params.tripId as string;
    const expenseId = req.params.expenseId as string;

    const existing = await prisma.tripExpense.findFirst({
      where: { id: expenseId, tripId, trip: tripMemberFilter(req.user!.id, [...EDIT_ROLES]) },
    });
    if (!existing) {
      res.status(404).json({ error: "Expense not found" });
      return;
    }

    await prisma.tripExpense.delete({ where: { id: expenseId } });

    void recordTripEvent({
      tripId,
      actorId: req.user!.id,
      type: "EXPENSE_DELETED",
      metadata: {
        title: existing.title,
        amount: Number(existing.amount),
        currency: existing.currency,
      },
    });

    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Failed to delete expense" });
  }
});

export default router;
