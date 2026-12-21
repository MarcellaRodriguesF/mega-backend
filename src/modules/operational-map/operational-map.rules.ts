/**
 * Regras de localização do Mapa Operacional.
 *
 * Nenhuma coordenada é criada: todo registro herda a posição de uma unidade
 * com vínculo gravado no banco, e só quando o endereço dessa unidade tem
 * latitude e longitude válidas.
 *
 * - Unidade: coordenadas do próprio endereço (UnitAddress).
 * - Implantação: unidade vinculada à implantação (Implementation.unitId).
 * - Atividade vinculada: unidade da implantação dela.
 * - Atividade independente: unidade vinculada diretamente à atividade
 *   (Activity.unitId), quando houver. Sem esse vínculo, fica fora do mapa.
 */

export const LOCATION_ISSUES = ["NO_UNIT", "UNIT_WITHOUT_COORDINATES"] as const;
export type LocationIssue = (typeof LOCATION_ISSUES)[number];

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export function validCoordinates(
  address: { latitude: number | null; longitude: number | null } | null | undefined,
): Coordinates | null {
  if (!address) return null;
  const { latitude, longitude } = address;
  if (latitude == null || longitude == null) return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

/** Unidade cuja posição a atividade herda (ver regra no topo do arquivo). */
export function activityLocationUnitId(activity: {
  implementationId: string | null;
  unitId: string | null;
  implementation: { unitId: string | null } | null;
}): string | null {
  if (activity.implementationId) return activity.implementation?.unitId ?? null;
  return activity.unitId;
}

export type MapLocation =
  | { unitId: string; latitude: number; longitude: number; issue: null }
  | { unitId: string | null; latitude: null; longitude: null; issue: LocationIssue };

export function resolveLocation(
  unitId: string | null,
  coordinatesByUnit: ReadonlyMap<string, Coordinates>,
): MapLocation {
  if (!unitId) return { unitId: null, latitude: null, longitude: null, issue: "NO_UNIT" };
  const coordinates = coordinatesByUnit.get(unitId);
  if (!coordinates) return { unitId, latitude: null, longitude: null, issue: "UNIT_WITHOUT_COORDINATES" };
  return { unitId, ...coordinates, issue: null };
}

/** Soma contagens agrupadas por uma chave derivada (ex.: implantação -> unidade). */
export function countBy<T>(rows: readonly T[], keyOf: (row: T) => string | null): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Opções únicas e ordenadas para os filtros. */
export function uniqueOptions(entries: readonly { id: string | null | undefined; name: string | null | undefined }[]) {
  const byId = new Map<string, string>();
  for (const entry of entries) {
    if (!entry.id || byId.has(entry.id)) continue;
    byId.set(entry.id, entry.name?.trim() || "Sem nome");
  }
  return [...byId.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
}
