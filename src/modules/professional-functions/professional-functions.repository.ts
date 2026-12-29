import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import type { Db } from "../../database/transaction.js";

const select = {
  id: true,
  name: true,
  description: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { users: true } },
} as const;

export class ProfessionalFunctionsRepository {
  list(filters: { status: "ACTIVE" | "INACTIVE" | "ALL"; search?: string }) {
    const where: Prisma.ProfessionalFunctionWhereInput = {
      ...(filters.status !== "ALL" && { isActive: filters.status === "ACTIVE" }),
      ...(filters.search && { name: { contains: filters.search, mode: "insensitive" } }),
    };
    return prisma.professionalFunction.findMany({ where, select, orderBy: [{ isActive: "desc" }, { name: "asc" }] });
  }

  findById(id: string, db: Db = prisma) {
    return db.professionalFunction.findUnique({ where: { id }, select });
  }

  findByNameKey(nameKey: string, db: Db = prisma) {
    return db.professionalFunction.findUnique({ where: { nameKey }, select: { id: true } });
  }

  create(data: { name: string; nameKey: string; description: string | null }, db: Db) {
    return db.professionalFunction.create({ data, select });
  }

  update(id: string, data: Prisma.ProfessionalFunctionUpdateInput, db: Db) {
    return db.professionalFunction.update({ where: { id }, data, select });
  }

  delete(id: string, db: Db) {
    return db.professionalFunction.delete({ where: { id } });
  }
}
