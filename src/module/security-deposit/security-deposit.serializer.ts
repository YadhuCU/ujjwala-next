import { Prisma } from "@/generated/client";
import type { getDepositsHeld } from "./security-deposit.service";

const person = { select: { id: true, name: true, username: true } } as const;

export const refundInclude = {
  product: { select: { id: true, name: true } },
  customer: { select: { id: true, name: true } },
  fieldStaff: person,
  createdBy: person,
  reversedBy: person,
} as const;

export type RefundWithRelations = Prisma.SecurityDepositRefundGetPayload<{
  include: typeof refundInclude;
}>;

export function serializeRefund(refund: RefundWithRelations) {
  return {
    ...refund,
    refundNo: refund.refundNo ?? undefined,
    unitAmount: refund.unitAmount.toNumber(),
    amount: refund.amount.toNumber(),
    customerId: refund.customerId ?? undefined,
    customer: refund.customer ?? undefined,
    fieldStaffId: refund.fieldStaffId ?? undefined,
    fieldStaff: refund.fieldStaff ?? undefined,
    notes: refund.notes ?? undefined,
    createdBy: refund.createdBy ?? undefined,
    // Set once the refund has been undone; it no longer counts anywhere
    reversedAt: refund.reversedAt ?? undefined,
    reversedBy: refund.reversedBy ?? undefined,
  };
}

export function serializeRefunds(refunds: RefundWithRelations[]) {
  return refunds.map(serializeRefund);
}

export type RefundResponse = ReturnType<typeof serializeRefund>;

/** One row per cylinder size; already plain numbers. */
export type DepositHeldResponse = Awaited<
  ReturnType<typeof getDepositsHeld>
>[number];
