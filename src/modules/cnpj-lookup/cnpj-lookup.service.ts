import { ApiError, RateLimitError } from "../../shared/http/api-error.js";
import { isValidCnpj, maskCnpj, normalizeCnpj } from "../../shared/documents/cnpj.js";
import { FixedWindowCounter } from "../../shared/security/rate-limiter.js";
import type { CnpjLookupResult, CnpjProvider } from "./cnpj-lookup.types.js";
import { BrasilApiProvider } from "./providers/brasilapi.provider.js";
import { CnpjaProvider } from "./providers/cnpja.provider.js";

export interface CnpjLookupOptions {
  /** Tempo máximo de cada provedor. */
  timeoutMs: number;
  /** Validade do cache de empresas encontradas. */
  cacheTtlMs: number;
  /** Validade do cache de "não encontrado" (menor: o cadastro pode surgir). */
  notFoundTtlMs: number;
  maxCacheEntries: number;
  /** Consultas à fonte por usuário dentro da janela (cache não conta). */
  perUserLimit: number;
  windowMs: number;
  now: () => number;
}

const int = (value: string | undefined, fallback: number) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export function defaultOptions(): CnpjLookupOptions {
  return {
    timeoutMs: int(process.env.CNPJ_LOOKUP_TIMEOUT_MS, 6000),
    cacheTtlMs: int(process.env.CNPJ_LOOKUP_CACHE_TTL_MS, 24 * 3_600_000),
    notFoundTtlMs: 3_600_000,
    maxCacheEntries: 1000,
    perUserLimit: int(process.env.CNPJ_LOOKUP_PER_USER_LIMIT, 20),
    windowMs: 60_000,
    now: Date.now,
  };
}

/** Ordem dos provedores por CNPJ_LOOKUP_PROVIDERS (padrão: brasilapi,cnpja). */
export function defaultProviders(): CnpjProvider[] {
  const available: Record<string, () => CnpjProvider> = {
    brasilapi: () => new BrasilApiProvider(),
    cnpja: () => new CnpjaProvider(),
  };
  const names = (process.env.CNPJ_LOOKUP_PROVIDERS ?? "brasilapi,cnpja")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item in available);
  return (names.length ? names : ["brasilapi"]).map((name) => available[name]!());
}

type CacheEntry = { expiresAt: number; result: Omit<CnpjLookupResult, "cached"> | null };

/**
 * Consulta de CNPJ independente do provedor. Só consulta e normaliza: nunca
 * grava cliente (a gravação acontece quando o usuário salva o formulário).
 */
export class CnpjLookupService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<Omit<CnpjLookupResult, "cached"> | null>>();
  private readonly counter: FixedWindowCounter;

  constructor(
    private readonly providers: CnpjProvider[] = defaultProviders(),
    private readonly options: CnpjLookupOptions = defaultOptions(),
  ) {
    this.counter = new FixedWindowCounter(options.windowMs, options.now);
  }

  async lookup(rawCnpj: string, actorId: string): Promise<CnpjLookupResult> {
    const cnpj = normalizeCnpj(rawCnpj);
    if (!isValidCnpj(cnpj)) {
      throw new ApiError("CNPJ inválido. Confira os 14 caracteres e os dígitos verificadores.", 422, "CNPJ_INVALID");
    }

    const cached = this.cache.get(cnpj);
    if (cached && cached.expiresAt > this.options.now()) {
      if (!cached.result) throw this.notFound();
      return { ...cached.result, cached: true };
    }

    // Mesma consulta em andamento (outro usuário ou duplo disparo): aguarda a mesma resposta.
    let pending = this.inFlight.get(cnpj);
    if (!pending) {
      if (this.counter.count(actorId) >= this.options.perUserLimit) {
        throw new RateLimitError(
          "Muitas consultas de CNPJ em pouco tempo. Aguarde um instante e tente novamente.",
          "CNPJ_LOOKUP_RATE_LIMITED",
          Math.max(1, Math.ceil(this.counter.retryAfterMs(actorId) / 1000)),
        );
      }
      this.counter.increment(actorId);
      pending = this.fetchFromProviders(cnpj).finally(() => this.inFlight.delete(cnpj));
      this.inFlight.set(cnpj, pending);
    }

    const result = await pending;
    if (!result) throw this.notFound();
    return { ...result, cached: false };
  }

  private notFound() {
    return new ApiError("Não encontramos dados para este CNPJ.", 404, "CNPJ_NOT_FOUND");
  }

  private async fetchFromProviders(cnpj: string) {
    const failures: string[] = [];
    let rejected = 0;
    for (const provider of this.providers) {
      const started = this.options.now();
      try {
        const outcome = await provider.lookup(cnpj, AbortSignal.timeout(this.options.timeoutMs));
        const elapsed = this.options.now() - started;
        if (outcome.kind === "found") {
          console.info(`[cnpj] ${provider.name} encontrado em ${elapsed}ms (${maskCnpj(cnpj)})`);
          const result = { data: outcome.data, provider: provider.label, fetchedAt: new Date(this.options.now()).toISOString() };
          this.remember(cnpj, result, this.options.cacheTtlMs);
          return result;
        }
        if (outcome.kind === "not_found") {
          console.info(`[cnpj] ${provider.name} não encontrou (${maskCnpj(cnpj)})`);
          this.remember(cnpj, null, this.options.notFoundTtlMs);
          return null;
        }
        if (outcome.kind === "rejected") {
          rejected += 1;
          failures.push(`${provider.name}: formato não reconhecido`);
          continue;
        }
        failures.push(`${provider.name}: ${outcome.reason}`);
      } catch (error) {
        const reason = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError") ? "tempo esgotado" : "falha de rede";
        failures.push(`${provider.name}: ${reason}`);
      }
    }
    // Nenhuma fonte reconhece o CNPJ (ex.: alfanumérico ainda não suportado): trata como não encontrado.
    if (rejected === this.providers.length) {
      console.info(`[cnpj] nenhuma fonte reconhece o formato (${maskCnpj(cnpj)})`);
      this.remember(cnpj, null, this.options.notFoundTtlMs);
      return null;
    }
    console.warn(`[cnpj] fontes indisponíveis (${maskCnpj(cnpj)}): ${failures.join("; ")}`);
    throw new ApiError(
      "Não foi possível consultar o CNPJ neste momento.",
      503,
      "CNPJ_LOOKUP_UNAVAILABLE",
    );
  }

  private remember(cnpj: string, result: CacheEntry["result"], ttlMs: number) {
    if (this.cache.size >= this.options.maxCacheEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(cnpj, { expiresAt: this.options.now() + ttlMs, result });
  }
}
