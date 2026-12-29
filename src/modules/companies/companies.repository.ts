import { prisma } from "../../database/prisma.js";
import { inTransaction, type Db } from "../../database/transaction.js";
import type {
  CreateCompanyData,
  UpdateCompanyData,
} from "./companies.types.js";

export class CompaniesRepository {
  create(data: CreateCompanyData, db: Db = prisma) {
    const { address, ...companyData } = data;

    return db.company.create({
      data: {
        ...companyData,
        ...(address && {
          addresses: {
            create: address,
          },
        }),
      },
      include: {
        addresses: true,
      },
    });
  }

  findAll() {
    return prisma.company.findMany({
      orderBy: {
        createdAt: "desc",
      },
      include: {
        addresses: true,
      },
    });
  }

  findById(id: string, db: Db = prisma) {
    return db.company.findUnique({
      where: { id },
      include: {
        addresses: true,
        contacts: true,
        opportunities: true,
      },
    });
  }

  findByCnpj(cnpj: string) {
    return prisma.company.findUnique({
      where: { cnpj },
    });
  }

  async update(id: string, data: UpdateCompanyData, db: Db = prisma) {
    const { address, ...companyData } = data;

    return inTransaction(db, async (transaction) => {
      await transaction.company.update({
        where: { id },
        data: companyData,
      });

      if (address) {
        // Primeiro tenta localizar o endereço principal.
        let existingAddress = await transaction.companyAddress.findFirst({
          where: {
            companyId: id,
            isPrimary: true,
          },
        });

        // Se não houver endereço principal, reutiliza o mais antigo.
        if (!existingAddress) {
          existingAddress = await transaction.companyAddress.findFirst({
            where: {
              companyId: id,
            },
            orderBy: {
              createdAt: "asc",
            },
          });
        }

        if (existingAddress) {
          await transaction.companyAddress.update({
            where: {
              id: existingAddress.id,
            },
            data: address,
          });
        } else {
          await transaction.companyAddress.create({
            data: {
              ...address,
              companyId: id,
            },
          });
        }
      }

      return transaction.company.findUnique({
        where: { id },
        include: {
          addresses: true,
          contacts: true,
          opportunities: true,
        },
      });
    });
  }

  async delete(id: string, db: Db = prisma) {
    return db.company.delete({
      where: { id },
    });
  }
}
