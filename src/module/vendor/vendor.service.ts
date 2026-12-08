import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/client";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { writeActivity } from "@/module/activity/activity.service";
import { describeChanges } from "@/module/activity/activity.summary";
import type {
  CreateVendorInput,
  UpdateVendorInput,
  VendorQuery,
} from "./vendor.payload.schema";
import { NAME_MAX_LENGTH, retiredName } from "@/lib/soft-delete";

// =============================================================================
// GUARDS
// =============================================================================

async function assertVendorExists(tx: Prisma.TransactionClient, id: number) {
  const vendor = await tx.vendor.findFirst({
    where: { id, isDeleted: false },
  });

  if (!vendor) throw new NotFoundError(`Vendor #${id} not found`);
  return vendor;
}

// Purchases and their batches point at the vendor with `onDelete: Restrict`.
// Retiring one with history would orphan that paperwork in the UI.
async function assertVendorHasNoHistory(
  tx: Prisma.TransactionClient,
  id: number,
) {
  const [purchases, stocks] = await Promise.all([
    tx.purchase.count({ where: { vendorId: id, isDeleted: false } }),
    tx.stock.count({ where: { vendorId: id, isDeleted: false } }),
  ]);

  if (purchases + stocks > 0)
    throw new ConflictError(
      "Cannot delete — this vendor has purchases or stock batches",
      { purchases, stocks },
    );
}

// =============================================================================
// CREATE
// =============================================================================

export async function createVendor(input: CreateVendorInput, userId?: number) {
  return prisma.$transaction(async (tx) => {
    const vendor = await tx.vendor.create({ data: input });

    await writeActivity(tx, {
      actorId: userId,
      action: "CREATE",
      module: "VENDOR",
      entityId: vendor.id,
      reference: vendor.name,
    });

    return vendor;
  });
}

// =============================================================================
// LIST
// =============================================================================

export async function getVendors(query: VendorQuery) {
  const { search } = query;

  return prisma.vendor.findMany({
    where: {
      isDeleted: false,
      ...(search && {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { phone: { contains: search, mode: "insensitive" as const } },
        ],
      }),
    },
    orderBy: { createdAt: "desc" },
  });
}

// =============================================================================
// SINGLE
// =============================================================================

export async function getVendorById(id: number) {
  return assertVendorExists(prisma, id);
}

// =============================================================================
// UPDATE
// =============================================================================

export async function updateVendor(
  id: number,
  input: UpdateVendorInput,
  userId?: number,
) {
  return prisma.$transaction(async (tx) => {
    const before = await assertVendorExists(tx, id);

    const vendor = await tx.vendor.update({
      where: { id },
      data: {
        name: input.name,
        phone: input.phone ?? null,
        address: input.address ?? null,
        gstNumber: input.gstNumber ?? null,
      },
    });

    await writeActivity(tx, {
      actorId: userId,
      action: "UPDATE",
      module: "VENDOR",
      entityId: id,
      reference: vendor.name,
      summary: describeChanges([
        ["Name", before.name, vendor.name],
        ["Phone", before.phone, vendor.phone],
        ["Address", before.address, vendor.address],
        ["GST", before.gstNumber, vendor.gstNumber],
      ]),
    });

    return vendor;
  });
}

// =============================================================================
// DELETE
// =============================================================================

export async function deleteVendor(id: number, userId?: number) {
  return prisma.$transaction(async (tx) => {
    const vendor = await assertVendorExists(tx, id);
    await assertVendorHasNoHistory(tx, id);

    await writeActivity(tx, {
      actorId: userId,
      action: "DELETE",
      module: "VENDOR",
      entityId: id,
      reference: vendor.name,
    });

    // Frees the name so the vendor can be added again (soft-delete.ts)
    return tx.vendor.update({
      where: { id },
      data: {
        isDeleted: true,
        name: retiredName(vendor.name, id, NAME_MAX_LENGTH.vendor),
      },
    });
  });
}
