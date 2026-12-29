import type { z } from "zod";

import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import {
  assertAccessManagementBundle,
  assertAdministratorRemains,
  assertCanDelegate,
  lockAdministration,
} from "../authorization/administration.js";
import { diffFields, permissionDelta, snapshotFields } from "../audit/audit.diff.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, recordAudit, type AuditEntry } from "../audit/audit.service.js";
import { AccessProfilesRepository } from "./access-profiles.repository.js";
import type {
  createAccessProfileSchema,
  updateAccessProfileSchema,
} from "./access-profiles.schemas.js";

type CreateAccessProfileData = z.infer<typeof createAccessProfileSchema>;
type UpdateAccessProfileData = z.infer<typeof updateAccessProfileSchema>;

export interface ProfilesActor {
  id: string;
  accessProfileId: string;
  /** IP da requisição, para a auditoria. */
  ip?: string | null;
}

const codesOfProfile = (profile: { profilePermissions: { permission: { code: string } }[] }) =>
  profile.profilePermissions.map((item) => item.permission.code).sort();

async function actorCodes(tx: Prisma.TransactionClient, accessProfileId: string) {
  const rows = await tx.profilePermission.findMany({
    where: { accessProfileId },
    select: { permission: { select: { code: true } } },
  });
  return new Set(rows.map((row) => row.permission.code));
}

const notFound = () =>
  new ApiError("Perfil de acesso não encontrado.", 404, "ACCESS_PROFILE_NOT_FOUND");

/**
 * Gestão de perfis (rota exige ACCESS_PROFILES_ACCESS). Regras da Entrega 3:
 * - permissões precisam existir no catálogo (desconhecidas são recusadas);
 * - só se concede o que quem age possui;
 * - perfil com permissões além das de quem age não pode ser editado por ele;
 * - alterações de permissões/status são serializadas e não podem deixar o
 *   sistema sem administrador ativo.
 */
export class AccessProfilesService {
  private repository = new AccessProfilesRepository();

  async findAll() {
    return this.repository.findAll();
  }

  async findById(id: string) {
    const profile = await this.repository.findById(id);
    if (!profile) throw notFound();
    return profile;
  }

  async findPermissions() {
    return this.repository.findPermissions();
  }

  async create(data: CreateAccessProfileData, actor: ProfilesActor) {
    return prisma.$transaction(async (tx) => {
      const existingProfile = await this.repository.findByName(data.name, tx);

      if (existingProfile) {
        throw new ApiError(
          "Já existe um perfil com esse nome.",
          409,
          "ACCESS_PROFILE_ALREADY_EXISTS",
        );
      }

      const permissions = await this.validatePermissionCodes(data.permissionCodes, tx);
      assertCanDelegate(await actorCodes(tx, actor.accessProfileId), data.permissionCodes);
      assertAccessManagementBundle(data.permissionCodes);

      const created = await this.repository.create(
        {
          name: data.name,
          description: data.description,
          permissionIds: permissions.map((permission) => permission.id),
        },
        tx,
      );

      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.ACCESS_PROFILE_CREATED,
        entityType: AUDIT_ENTITIES.ACCESS_PROFILE,
        entityId: created.id,
        changes: {
          ...snapshotFields(created, ["name", "description", "status"], "created"),
          permissions: { from: [], to: codesOfProfile(created) },
        },
      });

      return created;
    });
  }

  async update(id: string, data: UpdateAccessProfileData, actor: ProfilesActor) {
    return prisma.$transaction(async (tx) => {
      await lockAdministration(tx);

      const profile = await this.repository.findById(id, tx);
      if (!profile) throw notFound();

      const codes = await actorCodes(tx, actor.accessProfileId);
      assertCanDelegate(
        codes,
        profile.profilePermissions.map((item) => item.permission.code),
        "Você não pode alterar um perfil com permissões que você não possui.",
      );

      if (data.name) {
        const existingProfile = await this.repository.findByNameExcludingId(data.name, id, tx);

        if (existingProfile) {
          throw new ApiError(
            "Já existe um perfil com esse nome.",
            409,
            "ACCESS_PROFILE_ALREADY_EXISTS",
          );
        }
      }

      if (data.status === "INACTIVE" && profile.status === "ACTIVE") {
        const usersCount = await this.repository.findUsersCountByProfileId(id, tx);

        if (usersCount > 0) {
          throw new ApiError(
            "Não é possível inativar um perfil que possui usuários vinculados.",
            409,
            "ACCESS_PROFILE_HAS_USERS",
          );
        }
      }

      let permissionIds: string[] | undefined;

      if (data.permissionCodes !== undefined) {
        const permissions = await this.validatePermissionCodes(data.permissionCodes, tx);
        assertCanDelegate(codes, data.permissionCodes);
        assertAccessManagementBundle(data.permissionCodes);
        permissionIds = permissions.map((permission) => permission.id);
      }

      const updated = await this.repository.update(
        id,
        {
          name: data.name,
          description: data.description,
          status: data.status,
          permissionIds,
        },
        tx,
      );

      if (permissionIds !== undefined || data.status !== undefined) {
        await assertAdministratorRemains(tx);
      }

      const audit: AuditEntry[] = [];
      const dataChanges = diffFields(profile, updated, ["name", "description"]);
      if (dataChanges) {
        audit.push({ action: AUDIT_ACTIONS.ACCESS_PROFILE_UPDATED, entityType: AUDIT_ENTITIES.ACCESS_PROFILE, entityId: id, changes: dataChanges });
      }
      const statusChanges = diffFields(profile, updated, ["status"]);
      if (statusChanges) {
        audit.push({ action: AUDIT_ACTIONS.ACCESS_PROFILE_STATUS_CHANGED, entityType: AUDIT_ENTITIES.ACCESS_PROFILE, entityId: id, changes: statusChanges });
      }
      const delta = permissionDelta(codesOfProfile(profile), codesOfProfile(updated));
      if (delta.added.length || delta.removed.length) {
        audit.push({
          action: AUDIT_ACTIONS.ACCESS_PROFILE_PERMISSIONS_CHANGED,
          entityType: AUDIT_ENTITIES.ACCESS_PROFILE,
          entityId: id,
          changes: { added: delta.added, removed: delta.removed },
        });
      }
      await recordAudit(tx, actor, audit);

      return updated;
    });
  }

  private async validatePermissionCodes(codes: string[], tx: Prisma.TransactionClient) {
    const uniqueCodes = [...new Set(codes)];
    const permissions = await this.repository.findPermissionsByCodes(uniqueCodes, tx);

    if (permissions.length !== uniqueCodes.length) {
      const validCodes = new Set(
        permissions.map((permission) => permission.code),
      );
      const invalidCodes = uniqueCodes.filter((code) => !validCodes.has(code));

      throw new ApiError(
        `Permissões inválidas: ${invalidCodes.join(", ")}.`,
        400,
        "INVALID_PERMISSION_CODES",
      );
    }

    return permissions;
  }
}
