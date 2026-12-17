/**
 * Seed BASE (desenvolvimento): catálogo de permissões, perfis-base e o
 * administrador inicial. É o seed executado por `prisma db seed`.
 *
 * Garantias:
 * - recusa ambiente marcado como produção;
 * - não apaga nada;
 * - não altera perfis, vínculos nem usuários já existentes (só cria o que falta);
 * - a senha do administrador inicial vem de SEED_ADMIN_PASSWORD, sem padrão fixo.
 *
 * Operação explícita opcional: SEED_GRANT_MISSING_PERMISSIONS=true concede aos
 * perfis-base existentes as permissões do catálogo que ainda não possuem.
 *
 * Dados de demonstração ficam em prisma/seed-demo.ts, em banco isolado.
 */
import "dotenv/config";
import bcrypt from "bcrypt";

import {
  BASE_PROFILES,
  ensureProfile,
  syncPermissionCatalog,
} from "./seed/access-catalog.js";
import { announceTarget, createSeedClient, requirePassword } from "./seed/runtime.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL não foi definida.");

announceTarget("seed base", connectionString);

const prisma = createSeedClient(connectionString);
const ADMIN_EMAIL = (process.env.SEED_ADMIN_EMAIL?.trim() || "admin@mega.local").toLowerCase();
const grantMissing = process.env.SEED_GRANT_MISSING_PERMISSIONS === "true";

async function main() {
  const catalog = await syncPermissionCatalog(prisma);
  console.info(`Permissões: ${catalog.permissionsCreated} criadas, ${catalog.permissionsUpdated} atualizadas.`);

  const profileIds: Record<string, string> = {};
  for (const [key, profile] of Object.entries(BASE_PROFILES)) {
    const result = await ensureProfile(prisma, profile, { grantMissingOnExisting: grantMissing });
    profileIds[key] = result.id;
    console.info(
      `Perfil ${profile.name}: ${result.created ? "criado" : "já existia"}` +
        (result.permissionsGranted ? `, ${result.permissionsGranted} permissões concedidas` : ""),
    );
    if (!result.created && !grantMissing) {
      const missing = await prisma.permission.count({
        where: {
          code: { in: [...profile.permissionCodes] },
          profilePermissions: { none: { accessProfileId: result.id } },
        },
      });
      if (missing) {
        console.warn(
          `  ${missing} permissão(ões) do catálogo não estão no perfil ${profile.name}. ` +
            "Para concedê-las, execute novamente com SEED_GRANT_MISSING_PERMISSIONS=true.",
        );
      }
    }
  }

  const admin = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL }, select: { id: true } });
  if (admin) {
    console.info(`Administrador ${ADMIN_EMAIL} já existe; nenhum dado do usuário foi alterado.`);
  } else {
    const password = requirePassword("SEED_ADMIN_PASSWORD", "o administrador inicial");
    await prisma.user.create({
      data: {
        name: "Administrador",
        email: ADMIN_EMAIL,
        passwordHash: await bcrypt.hash(password, 12),
        accessProfileId: profileIds.administrator!,
        status: "ACTIVE",
      },
    });
    console.info(`Administrador ${ADMIN_EMAIL} criado.`);
  }

  console.info("Seed base concluído.");
}

main()
  .catch((error) => {
    console.error("Erro ao executar seed base:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
