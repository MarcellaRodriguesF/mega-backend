/**
 * Seed de DEMONSTRAÇÃO: popula um banco ISOLADO com uma operação fictícia
 * completa (usuários, clientes, unidades, provedores, implantações em vários
 * estados, cronogramas, histórico, documentos, notificações e chamados).
 *
 * Segurança:
 * - grava somente em DEMO_DATABASE_URL, cujo banco precisa terminar em "_demo"
 *   e ser diferente de DATABASE_URL;
 * - recusa ambiente marcado como produção;
 * - senha dos usuários vem de DEMO_USER_PASSWORD (sem padrão fixo);
 * - reexecutável: usa IDs estáveis e só cria o que falta, sem sobrescrever
 *   nem apagar registros. Para voltar ao estado original, recrie o banco com
 *   `npm run db:demo:reset -- --confirm <banco>`.
 *
 * Opcional: DEMO_REFERENCE_DATE=AAAA-MM-DD fixa a data usada como "hoje".
 */
import "dotenv/config";
import bcrypt from "bcrypt";

import { assertDisposableDatabase } from "../src/shared/database/database-target.js";
import { syncPermissionCatalog } from "./seed/access-catalog.js";
import { DemoContext } from "./seed/demo/context.js";
import { seedImplementations } from "./seed/demo/implementations.js";
import { seedOrganizations } from "./seed/demo/organizations.js";
import { seedPeople } from "./seed/demo/people.js";
import { seedTickets } from "./seed/demo/tickets.js";
import { announceTarget, createSeedClient, requirePassword } from "./seed/runtime.js";

const demoUrl = process.env.DEMO_DATABASE_URL?.trim();
if (!demoUrl) {
  throw new Error("DEMO_DATABASE_URL não definida. Configure um banco isolado terminado em _demo (ex.: .../mega_demo).");
}
assertDisposableDatabase(demoUrl, "demo", { developmentUrl: process.env.DATABASE_URL, variableName: "DEMO_DATABASE_URL" });
announceTarget("seed de demonstração", demoUrl);

// Arquivos de demonstração ficam separados dos arquivos do banco de desenvolvimento.
process.env.FILE_STORAGE_PATH = process.env.DEMO_FILE_STORAGE_PATH?.trim() || "storage-demo";

const referenceDate = process.env.DEMO_REFERENCE_DATE?.trim();
if (referenceDate && !/^\d{4}-\d{2}-\d{2}$/.test(referenceDate)) {
  throw new Error("DEMO_REFERENCE_DATE deve usar o formato AAAA-MM-DD.");
}

const prisma = createSeedClient(demoUrl);

async function main() {
  const password = requirePassword("DEMO_USER_PASSWORD", "todos os usuários de demonstração");
  const ctx = new DemoContext(prisma, await bcrypt.hash(password, 12), referenceDate || undefined);
  console.info(`Data de referência ("hoje") da demonstração: ${ctx.referenceDate}`);

  const catalog = await syncPermissionCatalog(prisma);
  ctx.stats.permission = { created: catalog.permissionsCreated, skipped: 0 };

  const people = await seedPeople(ctx);
  const orgs = await seedOrganizations(ctx);
  const implementations = await seedImplementations(ctx, people, orgs);
  await seedTickets(ctx, people, orgs);

  console.info("\nResumo (criados / já existentes):");
  for (const [model, value] of Object.entries(ctx.stats).sort(([a], [b]) => a.localeCompare(b))) {
    console.info(`  ${model.padEnd(24)} ${String(value.created).padStart(4)} / ${value.skipped}`);
  }
  console.info(`  arquivos PDF gravados     ${implementations.documentFilesWritten} (em ${process.env.FILE_STORAGE_PATH})`);
  console.info("\nCenários de implantação:");
  for (const item of implementations.implementations) console.info(`  - ${item.name}: ${item.label}`);
  console.info("\nSeed de demonstração concluído.");
}

main()
  .catch((error) => {
    console.error("Erro ao executar seed de demonstração:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
