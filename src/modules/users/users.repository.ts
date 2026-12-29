import type { Prisma } from "../../generated/prisma/client.js";

import { prisma } from "../../database/prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

const userSelect = {
  id: true,
  name: true,
  email: true,
  accessProfileId: true,
  status: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
  accessProfile: {
    select: {
      id: true,
      name: true,
      description: true,
      status: true,
    },
  },
  professionalFunctionId: true,
  professionalFunction: { select: { id: true, name: true, isActive: true } },
};

const profileWithCodes = {
  id: true,
  status: true,
  profilePermissions: { select: { permission: { select: { code: true } } } },
} as const;

export class UsersRepository {
  create(
    data: {
      name?: string;
      email: string;
      passwordHash: string;
      accessProfileId: string;
      professionalFunctionId?: string | null;
    },
    db: Db = prisma,
  ) {
    return db.user.create({
      data: {
        ...(data.name !== undefined && { name: data.name }),
        email: data.email,
        passwordHash: data.passwordHash,
        accessProfile: {
          connect: { id: data.accessProfileId },
        },
        ...(data.professionalFunctionId && { professionalFunction: { connect: { id: data.professionalFunctionId } } }),
      },
      select: userSelect,
    });
  }

  findAll() {
    return prisma.user.findMany({
      select: userSelect,
      // Desempate estável: usuários criados no mesmo instante (ex.: carga
      // inicial) não trocam de posição/página depois de uma edição.
      orderBy: [{ createdAt: "desc" }, { name: "asc" }, { id: "asc" }],
    });
  }

  findById(id: string, db: Db = prisma) {
    return db.user.findUnique({
      where: { id },
      select: userSelect,
    });
  }

  /** Usuário com as permissões do perfil atual (regras de delegação). */
  findForAdministration(id: string, db: Db = prisma) {
    return db.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        accessProfileId: true,
        accessProfile: { select: profileWithCodes },
        professionalFunctionId: true,
        professionalFunction: { select: { name: true } },
      },
    });
  }

  findByEmail(email: string, db: Db = prisma) {
    return db.user.findUnique({
      where: { email },
      select: {
        id: true,
      },
    });
  }

  findByEmailExcludingId(email: string, id: string, db: Db = prisma) {
    return db.user.findFirst({
      where: {
        email,
        id: { not: id },
      },
      select: {
        id: true,
      },
    });
  }

  findProfessionalFunctionById(id: string, db: Db = prisma) {
    return db.professionalFunction.findUnique({ where: { id }, select: { id: true, name: true, isActive: true } });
  }

  findAccessProfileById(id: string, db: Db = prisma) {
    return db.accessProfile.findUnique({
      where: { id },
      select: profileWithCodes,
    });
  }

  update(
    id: string,
    data: {
      name?: string;
      email?: string;
      passwordHash?: string;
      accessProfileId?: string;
      status?: string;
      professionalFunctionId?: string | null;
    },
    db: Db = prisma,
  ) {
    return db.user.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.email !== undefined && { email: data.email }),
        ...(data.passwordHash !== undefined && {
          passwordHash: data.passwordHash,
        }),
        ...(data.accessProfileId !== undefined && {
          accessProfile: {
            connect: { id: data.accessProfileId },
          },
        }),
        ...(data.status !== undefined && { status: data.status }),
        ...(data.professionalFunctionId !== undefined && {
          professionalFunction: data.professionalFunctionId
            ? { connect: { id: data.professionalFunctionId } }
            : { disconnect: true },
        }),
      },
      select: userSelect,
    });
  }
}

export function codesOf(profile: { profilePermissions: { permission: { code: string } }[] }) {
  return profile.profilePermissions.map((item) => item.permission.code);
}
