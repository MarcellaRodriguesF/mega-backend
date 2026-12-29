import { professionalFunctionNameKey } from "../../src/modules/professional-functions/professional-functions.rules.js";
import type { SeedClient } from "./runtime.js";

/**
 * Funções profissionais iniciais (cadastro dinâmico, editável pela tela de
 * Funções profissionais). Identificam a atuação da pessoa e NÃO concedem
 * permissões: acesso vem só do perfil.
 */
export const BASE_PROFESSIONAL_FUNCTIONS = [
  { name: "Engenheiro", description: "Responsável técnico por projetos, implantações e obras." },
  { name: "Técnico", description: "Execução técnica em campo: instalação, configuração e manutenção." },
  { name: "Supervisor", description: "Acompanha e valida a execução das equipes em campo." },
  { name: "Instalador", description: "Instalação física de equipamentos, cabos e infraestrutura." },
  { name: "Eletricista", description: "Instalações e manutenções elétricas." },
] as const;

/**
 * Cria as funções que ainda não existem (pela chave normalizada do nome).
 * Nunca altera nem desativa funções existentes. Devolve nome → id.
 */
export async function ensureProfessionalFunctions(
  prisma: SeedClient,
  functions: readonly { name: string; description: string }[] = BASE_PROFESSIONAL_FUNCTIONS,
  options: { idFor?: (name: string) => string; createdAt?: Date } = {},
) {
  const ids: Record<string, string> = {};
  let created = 0;
  for (const item of functions) {
    const nameKey = professionalFunctionNameKey(item.name);
    const existing = await prisma.professionalFunction.findUnique({ where: { nameKey }, select: { id: true } });
    if (existing) {
      ids[item.name] = existing.id;
      continue;
    }
    const record = await prisma.professionalFunction.create({
      data: {
        ...(options.idFor ? { id: options.idFor(item.name) } : {}),
        name: item.name,
        nameKey,
        description: item.description,
        ...(options.createdAt ? { createdAt: options.createdAt } : {}),
      },
      select: { id: true },
    });
    ids[item.name] = record.id;
    created += 1;
  }
  return { ids, created };
}
