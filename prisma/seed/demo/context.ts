import type { SeedClient } from "../runtime.js";
import { stableId } from "../runtime.js";

/** Namespace dos IDs de demonstração. Mudar o valor gera um conjunto novo. */
export const DEMO_NAMESPACE = "mega-demo-v2";

const TIME_ZONE_OFFSET = "-03:00"; // America/Sao_Paulo (sem horário de verão desde 2019)

function todayInSaoPaulo() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDays(isoDate: string, offset: number) {
  const value = new Date(`${isoDate}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}

export type Stats = Record<string, { created: number; skipped: number }>;

export class DemoContext {
  readonly referenceDate: string;
  readonly stats: Stats = {};
  /** Homologação: personagens fictícios ficam inativos (só histórico, sem login). */
  inactivePersonas = false;

  constructor(
    readonly prisma: SeedClient,
    readonly passwordHash: string,
    referenceDate?: string,
  ) {
    this.referenceDate = referenceDate ?? todayInSaoPaulo();
  }

  id(key: string) {
    return stableId(DEMO_NAMESPACE, key);
  }

  /** Data (coluna DATE) relativa à data de referência. */
  day(offset: number) {
    return new Date(`${addDays(this.referenceDate, offset)}T00:00:00.000Z`);
  }

  isoDay(offset: number) {
    return addDays(this.referenceDate, offset);
  }

  /** Instante no horário local de São Paulo, relativo à data de referência. */
  at(offset: number, hour = 9, minute = 0) {
    const hh = String(hour).padStart(2, "0");
    const mm = String(minute).padStart(2, "0");
    return new Date(`${addDays(this.referenceDate, offset)}T${hh}:${mm}:00.000${TIME_ZONE_OFFSET}`);
  }

  /** Converte uma data DATE em instante local (para startedAt/completedAt). */
  atDate(date: Date, hour: number) {
    const iso = date.toISOString().slice(0, 10);
    return new Date(`${iso}T${String(hour).padStart(2, "0")}:00:00.000${TIME_ZONE_OFFSET}`);
  }

  count(model: string, created: boolean) {
    const entry = (this.stats[model] ??= { created: 0, skipped: 0 });
    if (created) entry.created += 1;
    else entry.skipped += 1;
  }

  /**
   * Cria o registro somente se o ID estável ainda não existir.
   * Registros de demonstração existentes nunca são sobrescritos: para
   * restaurar o estado original, recrie o banco de demonstração.
   */
  async once(model: string, id: string, create: () => Promise<unknown>) {
    const delegate = (this.prisma as unknown as Record<string, { findUnique: (args: unknown) => Promise<unknown> }>)[model];
    if (!delegate) throw new Error(`Modelo desconhecido: ${model}`);
    const existing = await delegate.findUnique({ where: { id }, select: { id: true } });
    if (existing) {
      this.count(model, false);
      return false;
    }
    await create();
    this.count(model, true);
    return true;
  }
}

/** CNPJ fictício com dígitos verificadores válidos, a partir de 12 dígitos base. */
export function fictitiousCnpj(base12: string) {
  const digits = base12.split("").map(Number);
  const check = (numbers: number[], weights: number[]) => {
    const sum = numbers.reduce((total, value, index) => total + value * weights[index]!, 0);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const first = check(digits, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const second = check([...digits, first], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${base12}${first}${second}`;
}
