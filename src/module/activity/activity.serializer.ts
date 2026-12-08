import type { ActivityLogWithRelations } from "./activity.service";
import type { ActivityModule } from "./activity.modules";

export function serializeActivityLog(log: ActivityLogWithRelations) {
  return {
    id: log.id,
    action: log.action,
    module: log.module as ActivityModule,
    entityId: log.entityId ?? undefined,
    reference: log.reference ?? undefined,
    summary: log.summary ?? undefined,
    actorId: log.actorId ?? undefined,
    // The name at the time; a deleted user's entries keep it
    actorName: log.actorName ?? log.actor?.name ?? log.actor?.username ?? undefined,
    createdAt: log.createdAt.toISOString(),
  };
}

export type ActivityLogResponse = ReturnType<typeof serializeActivityLog>;
