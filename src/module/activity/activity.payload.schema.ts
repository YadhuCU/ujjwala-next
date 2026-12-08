import { z } from "zod";
import { ActivityAction } from "@/generated/enums";
import { ACTIVITY_MODULE_KEYS } from "./activity.modules";

const blankToUndefined = (v: unknown) => (v === "" || v === "all" ? undefined : v);

export const ActivityLogQuerySchema = z.object({
  actorId: z.preprocess(blankToUndefined, z.coerce.number().int().optional()),
  module: z.preprocess(blankToUndefined, z.enum(ACTIVITY_MODULE_KEYS).optional()),
  action: z.preprocess(blankToUndefined, z.enum(ActivityAction).optional()),
  /** India business days, yyyy-mm-dd */
  from: z.preprocess(blankToUndefined, z.coerce.date().optional()),
  to: z.preprocess(blankToUndefined, z.coerce.date().optional()),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export type ActivityLogQuery = z.infer<typeof ActivityLogQuerySchema>;
