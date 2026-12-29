import type { Prisma } from "../../../src/generated/prisma/client.js";
import { snapshotFields } from "../../../src/modules/audit/audit.diff.js";
import type { DemoContext } from "./context.js";
import { DEMO_USERS, type DemoPeople, type DemoUserKey } from "./people.js";

/**
 * Trilha de auditoria fictícia: ações administrativas da administradora da
 * demonstração (cadastro das funções profissionais, das contas e a
 * desativação de um usuário), no mesmo formato gravado pela API. A tabela é
 * somente inserção: o seed só cria registros que ainda não existem.
 */
export async function seedAuditTrail(ctx: DemoContext, people: DemoPeople) {
  const admin = people.users.admin;
  const entries: Prisma.AuditLogCreateManyInput[] = [];
  const add = (key: string, data: Omit<Prisma.AuditLogCreateManyInput, "id" | "actorUserId" | "ipAddress">) =>
    entries.push({ id: ctx.id(`audit:${key}`), actorUserId: admin.id, ipAddress: "192.0.2.10", ...data });

  const functions = await ctx.prisma.professionalFunction.findMany({ where: { id: { in: Object.values(people.functions) } }, orderBy: { name: "asc" } });
  functions.forEach((item, index) =>
    add(`function:${item.nameKey}`, {
      action: "PROFESSIONAL_FUNCTION_CREATED",
      entityType: "PROFESSIONAL_FUNCTION",
      entityId: item.id,
      changes: snapshotFields(item, ["name", "description", "isActive"], "created") as Prisma.InputJsonValue,
      createdAt: ctx.at(-120, 9, index),
    }),
  );

  const users = await ctx.prisma.user.findMany({
    where: { id: { in: Object.values(people.users).map((user) => user.id) } },
    select: { id: true, name: true, email: true, accessProfileId: true, status: true, professionalFunction: { select: { name: true } } },
  });
  (Object.keys(DEMO_USERS) as DemoUserKey[]).forEach((key, index) => {
    if (key === "admin") return;
    const user = users.find((item) => item.id === people.users[key].id);
    if (!user) return;
    const createdStatus = key === "executorInactive" ? "ACTIVE" : user.status;
    add(`user-created:${key}`, {
      action: "USER_CREATED",
      entityType: "USER",
      entityId: user.id,
      changes: {
        ...snapshotFields({ ...user, status: createdStatus }, ["name", "email", "accessProfileId", "status"], "created"),
        ...(user.professionalFunction && { professionalFunction: { from: null, to: user.professionalFunction.name } }),
      } as Prisma.InputJsonValue,
      createdAt: ctx.at(-90, 8, index * 3),
    });
  });

  const inactive = users.find((item) => item.id === people.users.executorInactive.id);
  if (inactive?.status === "INACTIVE") {
    add("user-status:executorInactive", {
      action: "USER_STATUS_CHANGED",
      entityType: "USER",
      entityId: inactive.id,
      changes: { status: { from: "ACTIVE", to: "INACTIVE" } },
      createdAt: ctx.at(-30, 14),
    });
  }

  const existing = new Set((await ctx.prisma.auditLog.findMany({ where: { id: { in: entries.map((item) => item.id!) } }, select: { id: true } })).map((item) => item.id));
  const missing = entries.filter((item) => !existing.has(item.id!));
  if (missing.length) await ctx.prisma.auditLog.createMany({ data: missing });
  ctx.stats.auditLog = { created: missing.length, skipped: existing.size };
}
