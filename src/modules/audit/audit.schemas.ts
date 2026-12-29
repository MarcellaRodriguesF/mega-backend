import { z } from "zod";

import { businessDayBounds } from "../../shared/dates/business-date.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from "./audit.service.js";

const optionalText = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? undefined : value), schema.optional());

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function periodBoundary(edge: "start" | "end") {
  return z.preprocess((value) => {
    if (typeof value !== "string" || !DATE_ONLY.test(value)) return value;
    if (Number.isNaN(Date.parse(`${value}T00:00:00Z`))) return value;
    return businessDayBounds(value)[edge];
  }, z.coerce.date());
}

export const listAuditLogsSchema = z
  .object({
    entityType: optionalText(z.enum(Object.values(AUDIT_ENTITIES) as [string, ...string[]])),
    entityId: optionalText(z.uuid()),
    actorUserId: optionalText(z.uuid()),
    action: optionalText(z.enum(Object.values(AUDIT_ACTIONS) as [string, ...string[]])),
    // "AAAA-MM-DD" = dia inteiro no fuso operacional (início para `from`,
    // fim para `to`); um instante ISO completo é usado como está.
    from: optionalText(periodBoundary("start")),
    to: optionalText(periodBoundary("end")),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: "A data inicial deve ser anterior à final.",
    path: ["from"],
  });

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsSchema>;
