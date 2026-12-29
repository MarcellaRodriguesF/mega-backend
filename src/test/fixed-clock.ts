/**
 * Relógio controlado para testes que dependem de "hoje".
 *
 * Com MEGA_TEST_NOW=<instante ISO 8601>, `Date` (inclusive o usado pela API,
 * que roda no mesmo processo do teste) passa a devolver esse instante fixo.
 * Assim o resultado não depende do horário em que o teste é executado; o
 * script `npm run test:clock` roda os testes sensíveis a data nos horários
 * críticos do fuso de Brasília (perto da meia-noite local e da meia-noite UTC).
 * Sem a variável, nada muda.
 */
import { mock } from "node:test";

const fixed = process.env.MEGA_TEST_NOW?.trim();

if (fixed) {
  const now = Date.parse(fixed);
  if (Number.isNaN(now)) throw new Error(`MEGA_TEST_NOW inválido: ${fixed}`);
  mock.timers.enable({ apis: ["Date"], now });
}

export const fixedClock = fixed ?? null;
