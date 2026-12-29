import bcrypt from "bcrypt";

import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import {
  assertAdministratorRemains,
  assertCanDelegate,
  lockAdministration,
} from "../authorization/administration.js";
import { AuthRepository } from "../auth/auth.repository.js";
import { diffFields, snapshotFields } from "../audit/audit.diff.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, recordAudit, type AuditEntry } from "../audit/audit.service.js";
import { assertSelectableFunction } from "../professional-functions/professional-functions.rules.js";
import { UsersRepository, codesOf } from "./users.repository.js";
import type { CreateUserInput, UpdateUserInput } from "./users.schemas.js";

export interface UsersActor {
  id: string;
  accessProfileId: string;
  sessionId?: string;
  /** IP da requisição, para a auditoria. */
  ip?: string | null;
}

const USER_AUDIT_FIELDS = ["name", "email", "accessProfileId", "status"] as const;

async function actorCodes(tx: Prisma.TransactionClient, accessProfileId: string) {
  const rows = await tx.profilePermission.findMany({
    where: { accessProfileId },
    select: { permission: { select: { code: true } } },
  });
  return new Set(rows.map((row) => row.permission.code));
}

const invalidProfile = () =>
  new ApiError(
    "Perfil de acesso não encontrado ou inativo.",
    400,
    "ACCESS_PROFILE_INVALID",
  );

/**
 * Gestão de usuários (rota exige USERS_ACCESS). Regras da Entrega 3:
 * - o perfil atribuído não pode ter permissões que quem age não possui;
 * - não se altera usuário com permissões além das de quem age;
 * - ninguém altera o próprio perfil ou status;
 * - mudanças de perfil/status são serializadas e não podem deixar o sistema
 *   sem administrador ativo;
 * - desativar ou trocar a senha encerra as sessões do usuário.
 */
export class UsersService {
  private readonly usersRepository = new UsersRepository();
  private readonly authRepository = new AuthRepository();

  async create(data: CreateUserInput, actor: UsersActor) {
    const passwordHash = await bcrypt.hash(data.password, 10);

    return prisma.$transaction(async (tx) => {
      await lockAdministration(tx);
      const existingUser = await this.usersRepository.findByEmail(data.email, tx);

      if (existingUser) {
        throw new ApiError(
          "Já existe um usuário cadastrado com este e-mail.",
          409,
          "USER_EMAIL_ALREADY_EXISTS",
        );
      }

      const accessProfile = await this.usersRepository.findAccessProfileById(data.accessProfileId, tx);
      if (!accessProfile || accessProfile.status !== "ACTIVE") throw invalidProfile();

      assertCanDelegate(
        await actorCodes(tx, actor.accessProfileId),
        codesOf(accessProfile),
        "Você não pode atribuir um perfil com permissões que você não possui.",
      );

      if (data.professionalFunctionId) {
        const selected = await this.usersRepository.findProfessionalFunctionById(data.professionalFunctionId, tx);
        assertSelectableFunction(selected, data.professionalFunctionId, null);
      }

      const created = await this.usersRepository.create(
        {
          ...(data.name !== undefined && { name: data.name }),
          email: data.email,
          passwordHash,
          accessProfileId: data.accessProfileId,
          professionalFunctionId: data.professionalFunctionId ?? null,
        },
        tx,
      );

      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.USER_CREATED,
        entityType: AUDIT_ENTITIES.USER,
        entityId: created.id,
        changes: {
          ...snapshotFields(created, USER_AUDIT_FIELDS, "created"),
          ...(created.professionalFunction && { professionalFunction: { from: null, to: created.professionalFunction.name } }),
        },
      });

      return created;
    });
  }

  async findAll() {
    return this.usersRepository.findAll();
  }

  async findById(id: string) {
    const user = await this.usersRepository.findById(id);

    if (!user) {
      throw new ApiError("Usuário não encontrado.", 404, "USER_NOT_FOUND");
    }

    return user;
  }

  async update(id: string, data: UpdateUserInput, actor: UsersActor) {
    const passwordHash = data.password ? await bcrypt.hash(data.password, 10) : undefined;

    return prisma.$transaction(async (tx) => {
      await lockAdministration(tx);

      const target = await this.usersRepository.findForAdministration(id, tx);
      if (!target) {
        throw new ApiError("Usuário não encontrado.", 404, "USER_NOT_FOUND");
      }

      const isSelf = target.id === actor.id;
      const profileChanging = data.accessProfileId !== undefined && data.accessProfileId !== target.accessProfileId;
      const statusChanging = data.status !== undefined && data.status !== target.status;

      if (isSelf && (profileChanging || statusChanging)) {
        throw new ApiError(
          "Você não pode alterar o próprio perfil de acesso ou status. Peça a outro administrador.",
          403,
          "USER_SELF_ADMIN_CHANGE_FORBIDDEN",
        );
      }

      const codes = await actorCodes(tx, actor.accessProfileId);
      if (!isSelf) {
        assertCanDelegate(
          codes,
          codesOf(target.accessProfile),
          "Você não pode alterar um usuário com permissões que você não possui.",
        );
      }

      if (profileChanging) {
        const accessProfile = await this.usersRepository.findAccessProfileById(data.accessProfileId!, tx);
        if (!accessProfile || accessProfile.status !== "ACTIVE") throw invalidProfile();
        assertCanDelegate(
          codes,
          codesOf(accessProfile),
          "Você não pode atribuir um perfil com permissões que você não possui.",
        );
      }

      const functionChanging =
        data.professionalFunctionId !== undefined && data.professionalFunctionId !== target.professionalFunctionId;
      if (functionChanging && data.professionalFunctionId) {
        const selected = await this.usersRepository.findProfessionalFunctionById(data.professionalFunctionId, tx);
        assertSelectableFunction(selected, data.professionalFunctionId, target.professionalFunctionId);
      }

      if (data.email) {
        const existingUser = await this.usersRepository.findByEmailExcludingId(data.email, id, tx);

        if (existingUser) {
          throw new ApiError(
            "Já existe outro usuário cadastrado com este e-mail.",
            409,
            "USER_EMAIL_ALREADY_EXISTS",
          );
        }
      }

      const updated = await this.usersRepository.update(
        id,
        {
          ...(data.name !== undefined && { name: data.name }),
          ...(data.email !== undefined && { email: data.email }),
          ...(passwordHash !== undefined && { passwordHash }),
          ...(profileChanging && { accessProfileId: data.accessProfileId }),
          ...(statusChanging && { status: data.status }),
          ...(functionChanging && { professionalFunctionId: data.professionalFunctionId ?? null }),
        },
        tx,
      );

      if (profileChanging || statusChanging) {
        await assertAdministratorRemains(tx);
      }

      const audit: AuditEntry[] = [];
      const dataChanges = diffFields(target, updated, ["name", "email"]);
      if (dataChanges) {
        audit.push({ action: AUDIT_ACTIONS.USER_DATA_UPDATED, entityType: AUDIT_ENTITIES.USER, entityId: id, changes: dataChanges });
      }
      if (profileChanging) {
        audit.push({
          action: AUDIT_ACTIONS.USER_PROFILE_CHANGED,
          entityType: AUDIT_ENTITIES.USER,
          entityId: id,
          changes: diffFields(target, updated, ["accessProfileId"]),
        });
      }
      if (statusChanging) {
        audit.push({
          action: AUDIT_ACTIONS.USER_STATUS_CHANGED,
          entityType: AUDIT_ENTITIES.USER,
          entityId: id,
          changes: diffFields(target, updated, ["status"]),
        });
      }
      if (functionChanging) {
        audit.push({
          action: AUDIT_ACTIONS.USER_PROFESSIONAL_FUNCTION_CHANGED,
          entityType: AUDIT_ENTITIES.USER,
          entityId: id,
          changes: {
            professionalFunction: {
              from: target.professionalFunction?.name ?? null,
              to: updated.professionalFunction?.name ?? null,
            },
          },
        });
      }
      if (passwordHash) {
        // Registra apenas que a senha mudou e por quem; nunca o valor.
        audit.push({
          action: AUDIT_ACTIONS.USER_PASSWORD_CHANGED,
          entityType: AUDIT_ENTITIES.USER,
          entityId: id,
          changes: { selfService: isSelf },
        });
      }
      await recordAudit(tx, actor, audit);

      if (statusChanging && data.status === "INACTIVE") {
        await this.authRepository.revokeUserSessions(id, "USER_DEACTIVATED", tx);
      } else if (passwordHash) {
        // Troca de senha encerra as outras sessões (mantém a de quem trocou a própria).
        await this.authRepository.revokeUserSessions(id, "PASSWORD_CHANGED", tx, isSelf ? actor.sessionId : undefined);
      }

      return updated;
    });
  }
}
