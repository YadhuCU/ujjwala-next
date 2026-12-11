import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/client";
import { NotFoundError } from "@/lib/errors";
import { writeActivity } from "@/module/activity/activity.service";
import {
  describeChanges,
  describeFields,
  rupees,
} from "@/module/activity/activity.summary";
import { SCOPES } from "@/lib/permissions";
import {
  assertCanAccessRecord,
  resolveScope,
  scopeFilter,
  type Actor,
} from "@/lib/access-scope";
import type {
  CreateExpenseInput,
  ExpenseQuery,
  UpdateExpenseInput,
} from "./expense.payload.schema";
import { calendarDayRange } from "@/lib/business-day";

// =============================================================================
// CONSTANTS
// =============================================================================

const expenseInclude = {
  createdBy: { select: { id: true, name: true } },
} as const;

// =============================================================================
// INTERNAL TYPES
// =============================================================================

// Who is asking. Whether they see everyone's spending or only their own is a
// granted permission (expense.read.all vs expense.read.own), not a role name.
export type ExpenseActor = Actor;

// =============================================================================
// GUARDS
// =============================================================================

async function assertExpenseExists(
  tx: Prisma.TransactionClient,
  id: number,
  actor: ExpenseActor,
) {
  const expense = await tx.expense.findFirst({
    where: { id, isDeleted: false },
    include: expenseInclude,
  });

  if (!expense) throw new NotFoundError(`Expense #${id} not found`);

  assertCanAccessRecord(
    actor,
    resolveScope(actor, SCOPES.EXPENSE),
    expense,
    "You can only manage expenses you created",
  );

  return expense;
}

// =============================================================================
// CREATE
// =============================================================================

export async function createExpense(
  input: CreateExpenseInput,
  userId: number,
) {
  return prisma.$transaction(async (tx) => {
    const expense = await tx.expense.create({
      data: { ...input, createdById: userId },
      include: expenseInclude,
    });

    await writeActivity(tx, {
      actorId: userId,
      action: "CREATE",
      module: "EXPENSE",
      entityId: expense.id,
      reference: expense.expense ?? `Expense #${expense.id}`,
      summary: describeFields([
        ["Amount", rupees(expense.amount)],
        ["Date", expense.date?.toISOString().slice(0, 10)],
      ]),
    });

    return expense;
  });
}

// =============================================================================
// LIST
// =============================================================================

export async function getExpenses(query: ExpenseQuery, actor: ExpenseActor) {
  const { search, from, to, page, limit } = query;
  const skip = (page - 1) * limit;

  const where = {
    isDeleted: false,
    // "all" adds nothing; "own" narrows to this user; "none" throws.
    ...scopeFilter(actor, resolveScope(actor, SCOPES.EXPENSE)),
    ...(search && {
      expense: { contains: search, mode: "insensitive" as const },
    }),
    ...((from || to) && {
      // A date-only column — see calendarDayRange
      date: calendarDayRange(from, to),
    }),
  };

  const [data, total] = await prisma.$transaction([
    prisma.expense.findMany({
      where,
      skip,
      take: limit,
      orderBy: { date: "desc" },
      include: expenseInclude,
    }),
    prisma.expense.count({ where }),
  ]);

  return {
    data,
    meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
}

// =============================================================================
// SINGLE
// =============================================================================

export async function getExpenseById(id: number, actor: ExpenseActor) {
  return assertExpenseExists(prisma, id, actor);
}

// =============================================================================
// UPDATE
// =============================================================================

export async function updateExpense(
  id: number,
  input: UpdateExpenseInput,
  actor: ExpenseActor,
) {
  return prisma.$transaction(async (tx) => {
    const before = await assertExpenseExists(tx, id, actor);

    const expense = await tx.expense.update({
      where: { id },
      data: input,
      include: expenseInclude,
    });

    await writeActivity(tx, {
      actorId: actor.userId,
      action: "UPDATE",
      module: "EXPENSE",
      entityId: id,
      reference: expense.expense ?? `Expense #${id}`,
      summary: describeChanges([
        ["Expense", before.expense, expense.expense],
        ["Date", before.date, expense.date],
        ["Amount", before.amount, expense.amount, (v) => rupees(v as number)],
      ]),
    });

    return expense;
  });
}

// =============================================================================
// DELETE
// =============================================================================

export async function deleteExpense(id: number, actor: ExpenseActor) {
  return prisma.$transaction(async (tx) => {
    const expense = await assertExpenseExists(tx, id, actor);

    await writeActivity(tx, {
      actorId: actor.userId,
      action: "DELETE",
      module: "EXPENSE",
      entityId: id,
      reference: expense.expense ?? `Expense #${id}`,
      summary: describeFields([["Amount", rupees(expense.amount)]]),
    });

    return tx.expense.update({
      where: { id },
      data: { isDeleted: true },
    });
  });
}
