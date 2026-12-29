/**
 * Roda os testes de integração sensíveis a "hoje" com o relógio fixado nos
 * horários críticos do fuso de Brasília (ver src/test/fixed-clock.ts), para
 * que o resultado não dependa da hora em que a suíte é executada.
 *
 *   npm run test:clock
 *
 * Usa o mesmo banco descartável dos testes de integração (TEST_DATABASE_URL).
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

const INSTANTS = [
  { label: "23h30 de Brasília (UTC já no dia seguinte)", iso: "2026-12-28T02:30:00.000Z" },
  { label: "00h30 de Brasília (logo após a virada local)", iso: "2026-12-28T03:30:00.000Z" },
  { label: "12h00 de Brasília", iso: "2026-12-28T15:00:00.000Z" },
];

const FILES = [
  "src/modules/reports/analytics.integration.test.ts",
  "src/modules/daily-reports/daily-reports.integration.test.ts",
  "src/modules/activities/activities.central.integration.test.ts",
  "src/modules/notifications/notifications.integration.test.ts",
];

const tsxCli = path.resolve("node_modules/tsx/dist/cli.mjs");
let failed = false;

for (const instant of INSTANTS) {
  console.info(`\n=== ${instant.label}: MEGA_TEST_NOW=${instant.iso}`);
  const result = spawnSync(process.execPath, [tsxCli, "--test", "--test-concurrency=1", ...FILES], {
    stdio: "inherit",
    env: { ...process.env, MEGA_TEST_NOW: instant.iso },
  });
  if (result.status !== 0) failed = true;
}

process.exit(failed ? 1 : 0);
