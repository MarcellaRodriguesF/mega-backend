import { Prisma } from "../../generated/prisma/client.js";

import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import { diffFields } from "../audit/audit.diff.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, recordAudit, type AuditActor } from "../audit/audit.service.js";
import { connectivityAuditView, CONNECTIVITY_AUDIT_FIELDS } from "../audit/audit.views.js";
import { RecordStatus } from "../../shared/enums/record-status.enum.js";
import {
  UnitConnectivitiesRepository,
  type UnitConnectivityDb,
} from "./unit-connectivities.repository.js";
import { assertMonitoringTarget } from "./unit-connectivities.rules.js";
import type {
  CreateUnitConnectivityInput,
  UpdateUnitConnectivityInput,
} from "./unit-connectivities.schemas.js";

const ACTIVE_UNIT_CONFLICT = {
  message: "Esta unidade já possui uma conectividade cadastrada.",
  statusCode: 409,
  code: "CONNECTIVITY_ALREADY_EXISTS",
} as const;

const DEFAULT_CONNECTIVITY_NAME = "";

export class UnitConnectivitiesService {
  private readonly repository = new UnitConnectivitiesRepository();

  async create(data: CreateUnitConnectivityInput, actor: AuditActor) {
    return this.withActiveConflict(() => prisma.$transaction(async (tx) => {
      await this.lockUnit(tx, data.unitId);
      await this.assertProvider(tx, data.providerId);

      const active = await this.repository.findActiveByUnit(tx, data.unitId);

      if (active) {
        throw new ApiError(
          ACTIVE_UNIT_CONFLICT.message,
          ACTIVE_UNIT_CONFLICT.statusCode,
          ACTIVE_UNIT_CONFLICT.code,
        );
      }

      const inactive = await this.repository.findLatestInactiveByCombo(tx, {
        unitId: data.unitId,
        providerId: data.providerId,
        technology: data.technology,
      });

      if (
        inactive &&
        inactive.providerId === data.providerId &&
        inactive.technology === data.technology
      ) {
        assertMonitoringTarget(
          {
            publicIp: data.publicIp !== undefined ? data.publicIp : inactive.publicIp,
            wanIp: inactive.wanIp,
            monitoringEnabled: data.monitoringEnabled ?? inactive.monitoringEnabled,
          },
          data,
        );
        const reactivated = await this.repository.update(tx, inactive.id, {
          status: RecordStatus.ACTIVE,
          ...(inactive.name !== undefined
            ? { name: this.connectivityName(inactive.name ?? undefined) }
            : {}),
          ...(data.publicIp !== undefined ? { publicIp: data.publicIp } : {}),
          ...(data.monitoringEnabled !== undefined ? { monitoringEnabled: data.monitoringEnabled } : {}),
          ...(data.observations !== undefined
            ? { observations: data.observations }
            : {}),
        });
        // Reativação de um registro inativo: para quem usa, é uma criação.
        await recordAudit(tx, actor, {
          action: AUDIT_ACTIONS.UNIT_CONNECTIVITY_CREATED,
          entityType: AUDIT_ENTITIES.UNIT_CONNECTIVITY,
          entityId: reactivated.id,
          changes: diffFields(connectivityAuditView(inactive), connectivityAuditView(reactivated), CONNECTIVITY_AUDIT_FIELDS),
        });
        return reactivated;
      }

      assertMonitoringTarget({ publicIp: data.publicIp, wanIp: null, monitoringEnabled: data.monitoringEnabled ?? false }, data);
      const created = await this.repository.create(tx, {
        unitId: data.unitId,
        providerId: data.providerId,
        name: this.connectivityName(inactive?.name ?? undefined),
        technology: data.technology,
        status: RecordStatus.ACTIVE,
        ...(data.publicIp !== undefined ? { publicIp: data.publicIp } : {}),
        ...(data.monitoringEnabled !== undefined ? { monitoringEnabled: data.monitoringEnabled } : {}),
        ...(data.observations !== undefined
          ? { observations: data.observations }
          : {}),
      });
      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.UNIT_CONNECTIVITY_CREATED,
        entityType: AUDIT_ENTITIES.UNIT_CONNECTIVITY,
        entityId: created.id,
        changes: diffFields(null, connectivityAuditView(created), CONNECTIVITY_AUDIT_FIELDS),
      });
      return created;
    }));
  }

  async findAll() {
    return this.repository.findAll();
  }

  async findById(id: string) {
    const connectivity = await this.repository.findById(id);

    if (!connectivity) {
      throw new ApiError(
        "Conectividade não encontrada.",
        404,
        "CONNECTIVITY_NOT_FOUND",
      );
    }

    return connectivity;
  }

  async findByUnitId(unitId: string) {
    const unit = await this.repository.findUnitById(unitId);

    if (!unit) {
      throw new ApiError(
        "Unidade não encontrada.",
        404,
        "CONNECTIVITY_UNIT_NOT_FOUND",
      );
    }

    return this.repository.findByUnitId(unitId);
  }

  async update(id: string, data: UpdateUnitConnectivityInput, actor: AuditActor) {
    const current = await this.repository.findById(id);

    if (!current) {
      throw new ApiError(
        "Conectividade não encontrada.",
        404,
        "CONNECTIVITY_NOT_FOUND",
      );
    }

    return this.withActiveConflict(() => prisma.$transaction(async (tx) => {
      await this.lockUnit(tx, current.unitId);

      const fresh = await this.repository.findById(id, tx);

      if (!fresh) {
        throw new ApiError(
          "Conectividade não encontrada.",
          404,
          "CONNECTIVITY_NOT_FOUND",
        );
      }

      if (data.providerId) {
        await this.assertProvider(tx, data.providerId);
      }

      assertMonitoringTarget(
        {
          publicIp: data.publicIp !== undefined ? data.publicIp : fresh.publicIp,
          wanIp: fresh.wanIp,
          monitoringEnabled: data.monitoringEnabled ?? fresh.monitoringEnabled,
        },
        data,
      );

      const updated = await this.repository.update(tx, fresh.id, {
        ...data,
        ...(data.name !== undefined
          ? { name: this.connectivityName(data.name) }
          : {}),
      });
      const changes = diffFields(connectivityAuditView(fresh), connectivityAuditView(updated), CONNECTIVITY_AUDIT_FIELDS);
      if (changes) {
        await recordAudit(tx, actor, {
          action: AUDIT_ACTIONS.UNIT_CONNECTIVITY_UPDATED,
          entityType: AUDIT_ENTITIES.UNIT_CONNECTIVITY,
          entityId: fresh.id,
          changes,
        });
      }
      return updated;
    }));
  }

  async delete(id: string, actor: AuditActor) {
    const current = await this.repository.findById(id);

    if (!current) {
      throw new ApiError(
        "Conectividade não encontrada.",
        404,
        "CONNECTIVITY_NOT_FOUND",
      );
    }

    return prisma.$transaction(async (tx) => {
      await this.lockUnit(tx, current.unitId);

      const fresh = await this.repository.findById(id, tx);

      if (!fresh) {
        throw new ApiError(
          "Conectividade não encontrada.",
          404,
          "CONNECTIVITY_NOT_FOUND",
        );
      }

      const inactivated = await this.repository.inactivate(tx, fresh.id);
      // "Excluir" conectividade a inativa (o registro é preservado).
      await recordAudit(tx, actor, {
        action: AUDIT_ACTIONS.UNIT_CONNECTIVITY_DELETED,
        entityType: AUDIT_ENTITIES.UNIT_CONNECTIVITY,
        entityId: fresh.id,
        changes: diffFields(connectivityAuditView(fresh), connectivityAuditView(inactivated), CONNECTIVITY_AUDIT_FIELDS),
      });
      return inactivated;
    });
  }

  private connectivityName(name?: string) {
    const trimmed = name?.trim();
    return trimmed ? trimmed : DEFAULT_CONNECTIVITY_NAME;
  }

  private async withActiveConflict<T>(action: () => Promise<T>) {
    try {
      return await action();
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ApiError(
          ACTIVE_UNIT_CONFLICT.message,
          ACTIVE_UNIT_CONFLICT.statusCode,
          ACTIVE_UNIT_CONFLICT.code,
        );
      }

      throw error;
    }
  }

  private async lockUnit(db: UnitConnectivityDb, unitId: string) {
    const unit = await this.repository.lockUnit(db, unitId);

    if (!unit) {
      throw new ApiError(
        "Unidade não encontrada.",
        404,
        "CONNECTIVITY_UNIT_NOT_FOUND",
      );
    }

    return unit;
  }

  private async assertProvider(db: UnitConnectivityDb, providerId: string) {
    const provider = await this.repository.findProviderById(providerId, db);

    if (!provider) {
      throw new ApiError(
        "Provedor não encontrado.",
        404,
        "CONNECTIVITY_PROVIDER_NOT_FOUND",
      );
    }
  }
}
