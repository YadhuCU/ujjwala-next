import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/client";
import { NotFoundError } from "@/lib/errors";
import { writeActivity } from "@/module/activity/activity.service";
import { describeChanges } from "@/module/activity/activity.summary";
import type {
  CreateLocationInput,
  LocationQuery,
  UpdateLocationInput,
} from "./location.payload.schema";

// =============================================================================
// GUARDS
// =============================================================================

async function assertLocationExists(
  tx: Prisma.TransactionClient,
  id: number,
) {
  const location = await tx.location.findUnique({ where: { id } });

  if (!location) throw new NotFoundError(`Location #${id} not found`);
  return location;
}

// =============================================================================
// CREATE
// =============================================================================

export async function createLocation(input: CreateLocationInput, userId?: number) {
  return prisma.$transaction(async (tx) => {
    const location = await tx.location.create({ data: input });

    await writeActivity(tx, {
      actorId: userId,
      action: "CREATE",
      module: "LOCATION",
      entityId: location.id,
      reference: location.name,
    });

    return location;
  });
}

// =============================================================================
// LIST
// =============================================================================

export async function getLocations(query: LocationQuery) {
  const { search } = query;

  return prisma.location.findMany({
    where: {
      ...(search && {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { district: { contains: search, mode: "insensitive" as const } },
          { locality: { contains: search, mode: "insensitive" as const } },
        ],
      }),
    },
    orderBy: { createdAt: "desc" },
  });
}

// =============================================================================
// SINGLE
// =============================================================================

export async function getLocationById(id: number) {
  return assertLocationExists(prisma, id);
}

// =============================================================================
// UPDATE
// =============================================================================

export async function updateLocation(
  id: number,
  input: UpdateLocationInput,
  userId?: number,
) {
  return prisma.$transaction(async (tx) => {
    const before = await assertLocationExists(tx, id);

    const location = await tx.location.update({
      where: { id },
      data: {
        name: input.name,
        district: input.district ?? null,
        locality: input.locality ?? null,
        pincode: input.pincode ?? null,
      },
    });

    await writeActivity(tx, {
      actorId: userId,
      action: "UPDATE",
      module: "LOCATION",
      entityId: id,
      reference: location.name,
      summary: describeChanges([
        ["Name", before.name, location.name],
        ["District", before.district, location.district],
        ["Locality", before.locality, location.locality],
        ["Pincode", before.pincode, location.pincode],
      ]),
    });

    return location;
  });
}

// =============================================================================
// DELETE
// Locations are loose master data with no history of their own, so this is a
// hard delete — Customer.locationId is `onDelete: SetNull`, so customers keep
// their records and simply lose the grouping.
// =============================================================================

export async function deleteLocation(id: number, userId?: number) {
  return prisma.$transaction(async (tx) => {
    const location = await assertLocationExists(tx, id);

    await writeActivity(tx, {
      actorId: userId,
      action: "DELETE",
      module: "LOCATION",
      entityId: id,
      reference: location.name,
    });

    return tx.location.delete({ where: { id } });
  });
}
