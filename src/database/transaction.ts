import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "./prisma.js";

/** Cliente do banco: o Prisma padrão ou uma transação em andamento. */
export type Db = Prisma.TransactionClient | typeof prisma;

/**
 * Executa `work` numa transação. Se `db` já for uma transação, reaproveita-a
 * (o Prisma não aninha transações interativas); senão abre uma nova.
 */
export function inTransaction<T>(db: Db, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return db === prisma ? prisma.$transaction(work) : work(db as Prisma.TransactionClient);
}
