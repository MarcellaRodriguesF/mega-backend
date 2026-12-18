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
import { UsersRepository, codesOf } from "./users.repository.js";
import type { CreateUserInput, UpdateUserInput } from "./users.schemas.js";

export interface UsersActor {
  id: string;
  accessProfileId: string;
  sessionId?: string;
}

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

      return this.usersRepository.create(
        {
          ...(data.name !== undefined && { name: data.name }),
          email: data.email,
          passwordHash,
          accessProfileId: data.accessProfileId,
        },
        tx,
      );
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
        },
        tx,
      );

      if (profileChanging || statusChanging) {
        await assertAdministratorRemains(tx);
      }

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
