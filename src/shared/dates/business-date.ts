/**
 * Estratégia de datas da plataforma (fonte única).
 *
 * 1. Instantes (data e hora: createdAt, openedAt, completedAt...) são gravados
 *    em UTC (timestamptz) e trafegam na API como ISO 8601 com "Z".
 * 2. Datas de calendário (colunas DATE: prazos, data do diário, planejamento)
 *    não têm fuso: são gravadas e comparadas como meia-noite UTC e trafegam
 *    como "AAAA-MM-DD".
 * 3. "Hoje", "atrasado", "dia de conclusão" e recortes de período são
 *    calculados no fuso operacional da MEGA (America/Sao_Paulo), nunca no fuso
 *    do servidor nem em UTC.
 * 4. O frontend exibe instantes no fuso do navegador e datas de calendário
 *    sem conversão de fuso.
 */
export const BUSINESS_TIME_ZONE = "America/Sao_Paulo";

/**
 * Deslocamento fixo usado para converter um dia de calendário em intervalo de
 * instantes. O Brasil não adota horário de verão desde 2019; se voltar a
 * adotar, este é o único ponto a ajustar.
 */
export const BUSINESS_UTC_OFFSET = "-03:00";

const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Dia de calendário (AAAA-MM-DD) de um instante, no fuso operacional. */
export function businessDayOf(instant: Date) {
  return dayFormatter.format(instant);
}

/** Mês (AAAA-MM) de um instante, no fuso operacional. */
export function businessMonthOf(instant: Date) {
  return businessDayOf(instant).slice(0, 7);
}

/** Hoje (AAAA-MM-DD) no fuso operacional. */
export function businessTodayIso(now: Date = new Date()) {
  return businessDayOf(now);
}

/** Hoje no fuso operacional, como meia-noite UTC (formato das colunas DATE). */
export function businessToday(now: Date = new Date()) {
  return dateOnly(businessTodayIso(now));
}

/** "AAAA-MM-DD" de uma coluna DATE (meia-noite UTC). */
export function isoDateOf(date: Date) {
  return date.toISOString().slice(0, 10);
}

/** Coluna DATE (meia-noite UTC) a partir de "AAAA-MM-DD". */
export function dateOnly(iso: string) {
  return new Date(`${iso}T00:00:00.000Z`);
}

/** Soma dias corridos a um "AAAA-MM-DD". */
export function addCalendarDays(iso: string, days: number) {
  return isoDateOf(new Date(dateOnly(iso).getTime() + days * 86_400_000));
}

/** Primeiro e último instante de um dia de calendário no fuso operacional. */
export function businessDayBounds(iso: string) {
  return {
    start: new Date(`${iso}T00:00:00.000${BUSINESS_UTC_OFFSET}`),
    end: new Date(`${iso}T23:59:59.999${BUSINESS_UTC_OFFSET}`),
  };
}
