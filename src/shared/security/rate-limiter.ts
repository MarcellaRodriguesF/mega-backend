/**
 * Contador de janela fixa em memória.
 *
 * Limitação conhecida: o estado é por processo. Com mais de uma instância da
 * API, cada uma conta separadamente (o limite efetivo é multiplicado pelo
 * número de instâncias) e reiniciar a API zera os contadores. Para vários
 * processos, trocar por um armazenamento compartilhado (ex.: Redis).
 */
export class FixedWindowCounter {
  private readonly entries = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  private current(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.resetAt <= this.now()) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }

  count(key: string) {
    return this.current(key)?.count ?? 0;
  }

  /** Milissegundos até a janela da chave terminar (0 se não houver registro). */
  retryAfterMs(key: string) {
    const entry = this.current(key);
    return entry ? Math.max(0, entry.resetAt - this.now()) : 0;
  }

  increment(key: string) {
    const entry = this.current(key);
    if (entry) {
      entry.count += 1;
      return entry.count;
    }
    this.prune();
    this.entries.set(key, { count: 1, resetAt: this.now() + this.windowMs });
    return 1;
  }

  reset(key: string) {
    this.entries.delete(key);
  }

  clear() {
    this.entries.clear();
  }

  private prune() {
    if (this.entries.size < 10_000) return;
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.resetAt <= now) this.entries.delete(key);
    }
  }
}
