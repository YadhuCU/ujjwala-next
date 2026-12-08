import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/client";
import { ActivityAction } from "@/generated/enums";
import { businessDayRange } from "@/lib/business-day";
import type { ActivityModule } from "./activity.modules";
import type { ActivityLogQuery } from "./activity.payload.schema";

// The owner's activity log: who created, edited or deleted what, and who
// signed in. Append-only — nothing updates or deletes an entry. Like
// `writeRbacAudit`, `writeActivity` takes the transaction client first so the
// entry commits with the change it describes, and rolls back with it.

// =============================================================================
// INTERNAL TYPES
// =============================================================================

type ActivityClient = Pick<Prisma.TransactionClient, "user" | "activityLog">;

export type ActivityEntry = {
  /** Who did it; omitted for a failed sign-in by an unknown username */
  actorId?: number | null;
  action: ActivityAction;
  module: ActivityModule;
  entityId?: number | null;
  /** What a person would call it — an invoice number, a customer's name */
  reference?: string | null;
  /** A short account of the change, from `activity.summary.ts` */
  summary?: string | null;
  /** Overrides the looked-up name — a failed sign-in records the username tried */
  actorName?: string | null;
};

// =============================================================================
// CONSTANTS
// =============================================================================

const activityInclude = {
  actor: { select: { id: true, name: true, username: true } },
} satisfies Prisma.ActivityLogInclude;

export type ActivityLogWithRelations = Prisma.ActivityLogGetPayload<{
  include: typeof activityInclude;
}>;

// =============================================================================
// WRITE HELPERS
// =============================================================================

const clip = (value: string | null | undefined, max: number) =>
  value ? value.slice(0, max) : value;

export async function writeActivity(tx: ActivityClient, entry: ActivityEntry) {
  // The name is kept on the entry: the log has to outlive the user it names
  let actorName = entry.actorName ?? null;
  if (!actorName && entry.actorId) {
    const actor = await tx.user.findUnique({
      where: { id: entry.actorId },
      select: { name: true, username: true },
    });
    actorName = actor?.name || actor?.username || null;
  }

  return tx.activityLog.create({
    data: {
      action: entry.action,
      module: entry.module,
      entityId: entry.entityId ?? null,
      reference: clip(entry.reference, 200) ?? null,
      summary: entry.summary ?? null,
      actorId: entry.actorId ?? null,
      actorName: clip(actorName, 200),
    },
  });
}

// =============================================================================
// LIST
// =============================================================================

export async function getActivityLogs(query: ActivityLogQuery) {
  const { page, limit } = query;

  const where: Prisma.ActivityLogWhereInput = {
    ...(query.actorId && { actorId: query.actorId }),
    ...(query.module && { module: query.module }),
    ...(query.action && { action: query.action }),
    ...((query.from || query.to) && { createdAt: businessDayRange(query.from, query.to) }),
  };

  const [data, total] = await Promise.all([
    prisma.activityLog.findMany({
      where,
      include: activityInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.activityLog.count({ where }),
  ]);

  return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } };
}

/** Everyone who has an entry, for the log's person filter. */
export async function getActivityActors() {
  const users = await prisma.user.findMany({
    where: { activityLogs: { some: {} } },
    select: { id: true, name: true, username: true },
    orderBy: [{ name: "asc" }, { username: "asc" }],
  });
  return users.map((u) => ({ id: u.id, name: u.name || u.username }));
}
