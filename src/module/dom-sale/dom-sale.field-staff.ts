import { Prisma } from "@/generated/client";
import { BadRequestError } from "@/lib/errors";
import { PERMISSIONS } from "@/lib/permissions";

/**
 * Who can be named as the field staff on a domestic sale, or on the refund of
 * a domestic security deposit: an active user who is allowed to make a sale.
 * Shared by the guards and the dropdown, so a form never offers someone the
 * server would refuse. A system role holds every permission without a row for
 * it, so it is matched on the flag.
 */
export const domesticFieldStaffWhere = {
  isActive: true,
  isDeleted: false,
  userRoles: {
    some: {
      role: {
        OR: [
          { isSystem: true },
          {
            rolePermissions: {
              some: { permission: { code: PERMISSIONS.DOMESTIC_SALE_CREATE } },
            },
          },
        ],
      },
    },
  },
} satisfies Prisma.UserWhereInput;

export async function assertIsFieldStaff(
  tx: Prisma.TransactionClient,
  userId: number,
) {
  const user = await tx.user.findFirst({
    where: { id: userId, ...domesticFieldStaffWhere },
    select: { id: true, name: true, username: true },
  });
  if (!user)
    throw new BadRequestError(
      "That user cannot make domestic sales — pick an active field staff member",
    );
  return user;
}
