import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import { diffFields, snapshotFields } from "../audit/audit.diff.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, recordAudit, type AuditActor } from "../audit/audit.service.js";
import { ProfessionalFunctionsRepository } from "./professional-functions.repository.js";
import { professionalFunctionNameKey } from "./professional-functions.rules.js";
import type {
  CreateProfessionalFunctionInput,
  ListProfessionalFunctionsQuery,
  UpdateProfessionalFunctionInput,
} from "./professional-functions.schemas.js";

const AUDIT_FIELDS = ["name", "description", "isActive"] as const;

type Row = NonNullable<Awaited<ReturnType<ProfessionalFunctionsRepository["findById"]>>>;

function present(row: Row) {
  const { _count, ...rest } = row;
  return { ...rest, usersCount: _count.users };
}

const notFound = () => new ApiError("Função profissional não encontrada.", 404, "PROFESSIONAL_FUNCTION_NOT_FOUND");
const duplicated = () =>
  new ApiError("Já existe uma função profissional com este nome.", 409, "PROFESSIONAL_FUNCTION_ALREADY_EXISTS", [
    { field: "name", message: "Já existe uma função com este nome." },
  ]);

/**
 * Funções profissionais (rota exige USERS_ACCESS, de quem administra
 * usuários). Cadastro independente dos perfis de acesso: nenhuma regra de
 * permissão consulta a função de um usuário.
 */
export class ProfessionalFunctionsService {
  private readonly repository = new ProfessionalFunctionsRepository();

  async list(query: ListProfessionalFunctionsQuery) {
    const rows = await this.repository.list(query);
    return rows.map(present);
  }

  async create(data: CreateProfessionalFunctionInput, actor: AuditActor) {
    const nameKey = professionalFunctionNameKey(data.name);
    return prisma.$transaction(async (tx) => {
      if (await this.repository.findByNameKey(nameKey, tx)) throw duplicated();
      const created = await this.repository.create({ name: data.name, nameKey, description: data.description ?? null }, tx);
      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.PROFESSIONAL_FUNCTION_CREATED,
        entityType: AUDIT_ENTITIES.PROFESSIONAL_FUNCTION,
        entityId: created.id,
        changes: snapshotFields(created, AUDIT_FIELDS, "created"),
      });
      return present(created);
    });
  }

  async update(id: string, data: UpdateProfessionalFunctionInput, actor: AuditActor) {
    return prisma.$transaction(async (tx) => {
      const current = await this.repository.findById(id, tx);
      if (!current) throw notFound();

      const nameKey = data.name !== undefined ? professionalFunctionNameKey(data.name) : undefined;
      if (nameKey !== undefined) {
        const other = await this.repository.findByNameKey(nameKey, tx);
        if (other && other.id !== id) throw duplicated();
      }

      const updated = await this.repository.update(
        id,
        {
          ...(data.name !== undefined && { name: data.name, nameKey }),
          ...(data.description !== undefined && { description: data.description }),
          ...(data.isActive !== undefined && { isActive: data.isActive }),
        },
        tx,
      );
      const changes = diffFields(current, updated, AUDIT_FIELDS);
      if (changes) {
        await recordAudit(tx, actor, {
          action: AUDIT_ACTIONS.PROFESSIONAL_FUNCTION_UPDATED,
          entityType: AUDIT_ENTITIES.PROFESSIONAL_FUNCTION,
          entityId: id,
          changes,
        });
      }
      return present(updated);
    });
  }

  /** Exclusão só sem usuários vinculados; com vínculo, a saída é desativar. */
  async delete(id: string, actor: AuditActor) {
    return prisma.$transaction(async (tx) => {
      const current = await this.repository.findById(id, tx);
      if (!current) throw notFound();
      if (current._count.users > 0) {
        throw new ApiError(
          `Esta função está vinculada a ${current._count.users} usuário(s). Desative-a em vez de excluir.`,
          409,
          "PROFESSIONAL_FUNCTION_IN_USE",
        );
      }
      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.PROFESSIONAL_FUNCTION_DELETED,
        entityType: AUDIT_ENTITIES.PROFESSIONAL_FUNCTION,
        entityId: id,
        changes: snapshotFields(current, AUDIT_FIELDS, "deleted"),
      });
      await this.repository.delete(id, tx);
      return null;
    });
  }
}
