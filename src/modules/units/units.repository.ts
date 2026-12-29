
import { prisma } from "../../database/prisma.js";
import { inTransaction, type Db } from "../../database/transaction.js";
import { RecordStatus } from "../../shared/enums/record-status.enum.js";
import type {
  CreateUnitData,
  UpdateUnitData,
} from "./units.types.js";

export class UnitsRepository {
  create(data: CreateUnitData, db: Db = prisma) {
    const { address, ...unitData } = data;

    return db.unit.create({
      data: {
        ...unitData,
        ...(address && {
          address: {
            create: address,
          },
        }),
      },
      include: {
        company: true,
        address: true,
        connectivities: true,
      },
    });
  }

  findAll() {
    return prisma.unit.findMany({
      orderBy: {
        createdAt: "desc",
      },
      include: {
        company: true,
        address: true,
        _count: {
          select: {
            connectivities: true,
            documents: true,
          },
        },
      },
    });
  }

  findById(id: string, db: Db = prisma) {
    return db.unit.findUnique({
      where: { id },
      include: {
        company: true,
        address: true,
        documents: true,
        connectivities: {
          include: {
            provider: true,
          },
        },
      },
    });
  }

  findByCompanyId(companyId: string, status?: string) {
    return prisma.unit.findMany({
      where: {
        companyId,
        ...(status ? { status } : {}),
      },
      orderBy: {
        name: "asc",
      },
      select: {
        id: true,
        name: true,
        status: true,
        connectivities: {
          where: {
            status: RecordStatus.ACTIVE,
          },
          orderBy: {
            updatedAt: "desc",
          },
          take: 1,
          select: {
            publicIp: true,
            provider: {
              select: {
                id: true,
                name: true,
                phone: true,
              },
            },
          },
        },
      },
    });
  }

  findCompanyById(companyId: string) {
    return prisma.company.findUnique({
      where: {
        id: companyId,
      },
      select: {
        id: true,
      },
    });
  }

  async update(id: string, data: UpdateUnitData, db: Db = prisma) {
    const { address, ...unitData } = data;

    return inTransaction(db, async (transaction) => {
      await transaction.unit.update({
        where: { id },
        data: unitData,
      });

      if (address) {
        const existingAddress = await transaction.unitAddress.findUnique({
          where: {
            unitId: id,
          },
        });

        if (existingAddress) {
          await transaction.unitAddress.update({
            where: {
              id: existingAddress.id,
            },
            data: address,
          });
        } else {
          await transaction.unitAddress.create({
            data: {
              ...address,
              unitId: id,
            },
          });
        }
      }

      return transaction.unit.findUnique({
        where: { id },
        include: {
          company: true,
          address: true,
          documents: true,
          connectivities: {
            include: {
              provider: true,
            },
          },
        },
      });
    });
  }

  delete(id: string, db: Db = prisma) {
    return db.unit.delete({
      where: { id },
    });
  }
}
