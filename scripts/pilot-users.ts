/**
 * Contas individuais dos participantes do piloto (homologação).
 *
 *   MEGA_ENV=homolog npx tsx scripts/pilot-users.ts <participantes.json> --confirm <banco>
 *
 * - Grava somente em DATABASE_URL de homologação (nome terminado em "_homolog",
 *   com MEGA_ENV=homolog). Recusa qualquer outro banco.
 * - Idempotente: e-mail já cadastrado é PULADO (nada é sobrescrito ou apagado).
 * - Senha inicial aleatória, nunca exibida nem gravada em claro: o
 *   participante define a própria senha em "Esqueci minha senha" (link de uso
 *   único por e-mail), o que também confirma o e-mail.
 * - Perfil: ADMINISTRADOR, ENGENHEIRO ou EXECUTOR (por nome). Função
 *   profissional opcional, por nome; é criada se ainda não existir
 *   (cadastro de funções, sem relação com permissões).
 *
 * Arquivo (não versionar; modelo em deploy/participants.example.json):
 *   [{ "name": "Nome", "email": "nome@empresa.com.br", "profile": "EXECUTOR", "professionalFunction": "Técnico" }]
 */
import "dotenv/config";
import bcrypt from "bcrypt";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import { z } from "zod";

import { professionalFunctionNameKey } from "../src/modules/professional-functions/professional-functions.rules.js";
import { assertDisposableDatabase, describeDatabaseUrl } from "../src/shared/database/database-target.js";
import { createSeedClient, isHomologSeedTarget } from "../prisma/seed/runtime.js";

const PROFILES = ["ADMINISTRADOR", "ENGENHEIRO", "EXECUTOR"] as const;
const participantSchema = z
  .object({
    name: z.string().trim().min(2).max(150),
    email: z.string().trim().toLowerCase().email().max(255),
    profile: z.enum(PROFILES),
    professionalFunction: z.string().trim().min(2).max(100).optional(),
  })
  .strict();

const [file] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const confirmIndex = process.argv.indexOf("--confirm");
const confirm = confirmIndex >= 0 ? process.argv[confirmIndex + 1] : undefined;
if (!file) throw new Error("Informe o arquivo de participantes (JSON).");

const url = process.env.DATABASE_URL?.trim();
if (!url) throw new Error("DATABASE_URL não definida.");
const target = assertDisposableDatabase(url, "homolog", { variableName: "DATABASE_URL" });
if (!isHomologSeedTarget(url)) throw new Error("Contas do piloto só em homologação: MEGA_ENV=homolog e banco terminado em _homolog.");
if (confirm !== target.database) throw new Error(`Confirme o banco de destino com --confirm ${target.database}`);

const participants = z.array(participantSchema).min(1).max(50).parse(JSON.parse(readFileSync(file, "utf8")));
const duplicated = participants.map((item) => item.email).filter((email, index, all) => all.indexOf(email) !== index);
if (duplicated.length) throw new Error(`E-mails repetidos no arquivo: ${[...new Set(duplicated)].join(", ")}`);

const prisma = createSeedClient(url);

async function main() {
  console.info(`Banco de homologação: ${describeDatabaseUrl(url!)}`);
  const profiles = await prisma.accessProfile.findMany({ where: { name: { in: [...PROFILES] }, status: "ACTIVE" }, select: { id: true, name: true } });
  const profileId = new Map(profiles.map((item) => [item.name, item.id]));
  const missing = PROFILES.filter((name) => !profileId.has(name));
  if (missing.length) throw new Error(`Perfis ausentes no banco (rode o seed base antes): ${missing.join(", ")}`);

  let created = 0;
  for (const participant of participants) {
    const existing = await prisma.user.findUnique({ where: { email: participant.email }, select: { id: true } });
    if (existing) {
      console.info(`- já existe, mantido sem alteração: ${participant.email}`);
      continue;
    }
    let professionalFunctionId: string | null = null;
    if (participant.professionalFunction) {
      const nameKey = professionalFunctionNameKey(participant.professionalFunction);
      const fn = await prisma.professionalFunction.upsert({
        where: { nameKey },
        update: {},
        create: { name: participant.professionalFunction, nameKey },
        select: { id: true },
      });
      professionalFunctionId = fn.id;
    }
    await prisma.user.create({
      data: {
        name: participant.name,
        email: participant.email,
        // Senha aleatória descartada: o acesso começa pelo link de redefinição.
        passwordHash: await bcrypt.hash(randomBytes(32).toString("base64url"), 12),
        accessProfileId: profileId.get(participant.profile)!,
        professionalFunctionId,
        status: "ACTIVE",
      },
    });
    created += 1;
    console.info(`+ criado: ${participant.email} (${participant.profile}${participant.professionalFunction ? `, ${participant.professionalFunction}` : ""})`);
  }
  console.info(`\n${created} conta(s) criada(s). Cada participante acessa ${process.env.APP_URL ?? "<APP_URL>"}/forgot-password e define a própria senha.`);
}

main()
  .catch((error) => {
    console.error("Falha:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
