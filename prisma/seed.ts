/**
 * Seed BASE: catálogo de permissões, os 3 perfis com a matriz definida
 * (ADMINISTRADOR, ENGENHEIRO, EXECUTOR), funções profissionais iniciais e,
 * exceto no banco de testes, o administrador inicial.
 *
 *   npm run seed                  → DATABASE_URL (desenvolvimento ou homologação)
 *   npm run seed:test             → TEST_DATABASE_URL, sem usuário (os testes criam os seus)
 *
 * Garantias:
 * - recusa produção (homologação só com MEGA_ENV=homolog e banco "_homolog");
 * - não apaga nada e não altera perfis, vínculos, funções nem usuários
 *   existentes (só cria o que falta); reexecução não duplica;
 * - senha do administrador: SEED_ADMIN_PASSWORD (.env, não versionado). Sem
 *   ela, a senha inicial é aleatória e descartada: o administrador define a
 *   própria em "Esqueci minha senha" (link de uso único; depende do SMTP).
 *
 * Operação explícita opcional: SEED_GRANT_MISSING_PERMISSIONS=true concede aos
 * perfis-base existentes as permissões do catálogo que ainda não possuem.
 *
 * Dados fictícios ficam em prisma/seed-demo.ts, em banco isolado.
 */
import "dotenv/config";
import bcrypt from "bcrypt";
import { randomBytes } from "node:crypto";

import { assertDisposableDatabase } from "../src/shared/database/database-target.js";
import { BASE_PROFILES, ensureProfile, syncPermissionCatalog } from "./seed/access-catalog.js";
import { ensureProfessionalFunctions } from "./seed/base-catalog.js";
import { announceTarget, createSeedClient, requirePassword } from "./seed/runtime.js";

const targetIndex = process.argv.indexOf("--target");
const target = targetIndex >= 0 ? process.argv[targetIndex + 1] : "default";
if (target !== "default" && target !== "test") throw new Error("Uso: tsx prisma/seed.ts [--target test]");

const connectionString = (target === "test" ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL)?.trim();
if (!connectionString) throw new Error(`${target === "test" ? "TEST_DATABASE_URL" : "DATABASE_URL"} não foi definida.`);
if (target === "test") {
  assertDisposableDatabase(connectionString, "test", { developmentUrl: process.env.DATABASE_URL, variableName: "TEST_DATABASE_URL" });
}

announceTarget(target === "test" ? "seed base (testes)" : "seed base", connectionString);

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

  const functions = await ensureProfessionalFunctions(prisma);
  console.info(`Funções profissionais: ${functions.created} criadas, ${Object.keys(functions.ids).length - functions.created} já existiam.`);

  if (target === "test") {
    console.info("Banco de testes: nenhum usuário criado (cada teste cria os seus).");
  } else {
    const admin = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL }, select: { id: true } });
    if (admin) {
      console.info(`Administrador ${ADMIN_EMAIL} já existe; nenhum dado do usuário foi alterado.`);
    } else {
      const fromEnv = Boolean(process.env.SEED_ADMIN_PASSWORD?.trim());
      const password = fromEnv ? requirePassword("SEED_ADMIN_PASSWORD", "o administrador inicial") : randomBytes(32).toString("base64url");
      await prisma.user.create({
        data: {
          name: "Administrador",
          email: ADMIN_EMAIL,
          passwordHash: await bcrypt.hash(password, 12),
          accessProfileId: profileIds.administrator!,
          status: "ACTIVE",
        },
      });
      console.info(
        `Administrador ${ADMIN_EMAIL} criado` +
          (fromEnv ? " (senha de SEED_ADMIN_PASSWORD)." : ' com senha aleatória descartada: defina a senha em "Esqueci minha senha".'),
      );
    }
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
