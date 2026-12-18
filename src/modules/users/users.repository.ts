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
      },
      select: userSelect,
    });
  }

  findAll() {
    return prisma.user.findMany({
      select: userSelect,
      orderBy: {
        createdAt: "desc",
      },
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
      select: { id: true, status: true, accessProfileId: true, accessProfile: { select: profileWithCodes } },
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
      },
      select: userSelect,
    });
  }
}

export function codesOf(profile: { profilePermissions: { permission: { code: string } }[] }) {
  return profile.profilePermissions.map((item) => item.permission.code);
}
