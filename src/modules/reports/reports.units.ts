import { prisma } from "../../database/prisma.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { deadlineWhere } from "../implementations/implementation-deadline.js";
import { validCoordinates } from "../operational-map/operational-map.rules.js";
import { barChart, byCountDesc, percent } from "./reports.helpers.js";
import { options, type CellValue, type ReportContext, type ReportDefinition } from "./reports.types.js";

const UNIT_STATUS_LABEL: Record<string, string> = { ACTIVE: "Ativa", INACTIVE: "Inativa" };

/** Mesma validação do Mapa Operacional: nada é estimado nem geocodificado aqui. */
const hasCoordinates = (address: { latitude: number | null; longitude: number | null } | null) => validCoordinates(address) !== null;

async function loadUnits(context: ReportContext) {
  const { filters } = context;
  const rows = await prisma.unit.findMany({
    where: {
      ...(filters.companyId ? { companyId: filters.companyId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
    },
    select: {
      id: true,
      name: true,
      type: true,
      status: true,
      company: { select: { id: true, tradeName: true } },
      address: { select: { city: true, state: true, latitude: true, longitude: true } },
    },
    orderBy: [{ name: "asc" }],
  });
  return rows.map((row) => ({ ...row, located: hasCoordinates(row.address) }));
}

const registered: ReportDefinition = {
  key: "units-registered",
  category: "units",
  title: "Unidades cadastradas",
  description: "Unidades com cliente, tipo, status, cidade e se têm coordenadas para o mapa.",
  permissions: [PERMISSIONS.UNITS],
  filters: ["company", "status"],
  periodMode: "none",
  statusOptions: options(UNIT_STATUS_LABEL),
  async run(context) {
    const rows = await loadUnits(context);
    const types = new Map<string, number>();
    rows.forEach((row) => types.set(row.type, (types.get(row.type) ?? 0) + 1));
    return {
      kpis: [
        { label: "Unidades", value: rows.length, format: "number" },
        { label: "Ativas", value: rows.filter((row) => row.status === "ACTIVE").length, format: "number" },
        { label: "Com coordenadas", value: rows.filter((row) => row.located).length, format: "number" },
        { label: "Sem coordenadas", value: rows.filter((row) => !row.located).length, format: "number", hint: "Não aparecem no Mapa Operacional." },
      ],
      chart: barChart("Unidades por tipo", [...types.entries()].map(([type, count]) => ({ type, count })).sort(byCountDesc("count", "type")), "type", [{ key: "count", label: "Unidades" }]),
      columns: [
        { key: "name", label: "Unidade", linkKey: "href" },
        { key: "client", label: "Cliente" },
        { key: "type", label: "Tipo" },
        { key: "status", label: "Status" },
        { key: "city", label: "Cidade / UF" },
        { key: "coordinates", label: "Coordenadas" },
      ],
      rows: rows.map((row) => ({
        href: `/units/${row.id}/general`,
        name: row.name,
        client: row.company.tradeName,
        type: row.type,
        status: UNIT_STATUS_LABEL[row.status] ?? row.status,
        city: [row.address?.city, row.address?.state].filter(Boolean).join(" / ") || null,
        coordinates: row.located ? "Sim" : "Não cadastradas",
      })),
      notes: ["Para cadastrar ou corrigir coordenadas, abra a unidade e edite o endereço."],
    };
  },
};

const byClient: ReportDefinition = {
  key: "units-by-client",
  category: "units",
  title: "Unidades por cliente",
  description: "Quantidade de unidades de cada cliente, ativas e com localização.",
  permissions: [PERMISSIONS.UNITS],
  filters: ["company", "status"],
  periodMode: "none",
  statusOptions: options(UNIT_STATUS_LABEL),
  async run(context) {
    const rows = await loadUnits(context);
    const groups = new Map<string, typeof rows>();
    rows.forEach((row) => groups.set(row.company.tradeName, [...(groups.get(row.company.tradeName) ?? []), row]));
    const grouped = [...groups.entries()]
      .map(([client, items]) => ({
        client,
        total: items.length,
        active: items.filter((item) => item.status === "ACTIVE").length,
        located: items.filter((item) => item.located).length,
        locatedShare: percent(items.filter((item) => item.located).length, items.length),
      }) as Record<string, CellValue>)
      .sort(byCountDesc("total", "client"));
    return {
      kpis: [
        { label: "Clientes com unidades", value: grouped.length, format: "number" },
        { label: "Unidades", value: rows.length, format: "number" },
      ],
      chart: barChart("Unidades por cliente", grouped, "client", [{ key: "total", label: "Unidades" }]),
      columns: [
        { key: "client", label: "Cliente" },
        { key: "total", label: "Unidades", format: "number" },
        { key: "active", label: "Ativas", format: "number" },
        { key: "located", label: "Com coordenadas", format: "number" },
        { key: "locatedShare", label: "Localizadas", format: "percent" },
      ],
      rows: grouped,
      notes: [],
    };
  },
};

const geographic: ReportDefinition = {
  key: "units-geographic",
  category: "units",
  title: "Distribuição geográfica",
  description: "Unidades por estado e cidade, com a pendência de coordenadas.",
  permissions: [PERMISSIONS.UNITS],
  filters: ["company", "status"],
  periodMode: "none",
  statusOptions: options(UNIT_STATUS_LABEL),
  async run(context) {
    const rows = await loadUnits(context);
    const groups = new Map<string, { state: string; city: string; items: typeof rows }>();
    for (const row of rows) {
      const state = row.address?.state?.trim().toUpperCase() || "Sem UF";
      const city = row.address?.city?.trim() || "Sem cidade";
      const key = `${state}|${city}`;
      const entry = groups.get(key) ?? { state, city, items: [] };
      entry.items.push(row);
      groups.set(key, entry);
    }
    const grouped = [...groups.values()]
      .map(({ state, city, items }) => ({
        state,
        city,
        total: items.length,
        located: items.filter((item) => item.located).length,
        missing: items.filter((item) => !item.located).length,
      }) as Record<string, CellValue>)
      .sort((a, b) => String(a.state).localeCompare(String(b.state)) || Number(b.total) - Number(a.total));
    const byState = new Map<string, number>();
    rows.forEach((row) => {
      const state = row.address?.state?.trim().toUpperCase() || "Sem UF";
      byState.set(state, (byState.get(state) ?? 0) + 1);
    });
    return {
      kpis: [
        { label: "Estados", value: [...byState.keys()].filter((state) => state !== "Sem UF").length, format: "number" },
        { label: "Cidades", value: grouped.filter((row) => row.city !== "Sem cidade").length, format: "number" },
        { label: "Com coordenadas", value: rows.filter((row) => row.located).length, format: "number" },
        { label: "Sem coordenadas", value: rows.filter((row) => !row.located).length, format: "number" },
      ],
      chart: barChart("Unidades por estado", [...byState.entries()].map(([state, count]) => ({ state, count })).sort(byCountDesc("count", "state")), "state", [{ key: "count", label: "Unidades" }], 27),
      columns: [
        { key: "state", label: "UF" },
        { key: "city", label: "Cidade" },
        { key: "total", label: "Unidades", format: "number" },
        { key: "located", label: "Com coordenadas", format: "number" },
        { key: "missing", label: "Sem coordenadas", format: "number" },
      ],
      rows: grouped,
      notes: ["Cidade e UF vêm do endereço cadastrado da unidade. Nenhuma coordenada é estimada."],
    };
  },
};

const implementationsByUnit: ReportDefinition = {
  key: "units-implementations",
  category: "units",
  title: "Implantações por unidade",
  description: "Implantações de cada unidade: total, em andamento, atrasadas e concluídas.",
  permissions: [PERMISSIONS.UNITS, PERMISSIONS.IMPLEMENTATIONS],
  filters: ["company"],
  periodMode: "none",
  async run(context) {
    const { filters, today } = context;
    const where = { unitId: { not: null }, ...(filters.companyId ? { companyId: filters.companyId } : {}) };
    const [byStatus, overdue, units] = await Promise.all([
      prisma.implementation.groupBy({ by: ["unitId", "status"], where, _count: { _all: true } }),
      prisma.implementation.groupBy({ by: ["unitId"], where: { AND: [where, deadlineWhere("OVERDUE", today)] }, _count: { _all: true } }),
      prisma.unit.findMany({
        where: filters.companyId ? { companyId: filters.companyId } : {},
        select: { id: true, name: true, company: { select: { tradeName: true } } },
      }),
    ]);
    const overdueByUnit = new Map(overdue.map((row) => [row.unitId, row._count._all]));
    const grouped = units
      .map((unit) => {
        const items = byStatus.filter((row) => row.unitId === unit.id);
        const count = (status?: string) => items.filter((row) => !status || row.status === status).reduce((sum, row) => sum + row._count._all, 0);
        return {
          href: `/units/${unit.id}/general`,
          unit: unit.name,
          client: unit.company.tradeName,
          total: count(),
          inProgress: count("IN_PROGRESS"),
          overdue: overdueByUnit.get(unit.id) ?? 0,
          completed: count("COMPLETED"),
        } as Record<string, CellValue>;
      })
      .filter((row) => Number(row.total) > 0)
      .sort(byCountDesc("total", "unit"));
    const withoutUnit = await prisma.implementation.count({ where: { unitId: null, ...(filters.companyId ? { companyId: filters.companyId } : {}) } });
    return {
      kpis: [
        { label: "Unidades com implantações", value: grouped.length, format: "number" },
        { label: "Implantações com unidade", value: grouped.reduce((sum, row) => sum + Number(row.total), 0), format: "number" },
        { label: "Implantações sem unidade", value: withoutUnit, format: "number" },
      ],
      chart: barChart("Implantações por unidade", grouped, "unit", [
        { key: "inProgress", label: "Em andamento" },
        { key: "completed", label: "Concluídas" },
      ]),
      columns: [
        { key: "unit", label: "Unidade", linkKey: "href" },
        { key: "client", label: "Cliente" },
        { key: "total", label: "Implantações", format: "number" },
        { key: "inProgress", label: "Em andamento", format: "number" },
        { key: "overdue", label: "Atrasadas", format: "number" },
        { key: "completed", label: "Concluídas", format: "number" },
      ],
      rows: grouped,
      notes: [],
    };
  },
};

export const UNIT_REPORTS = [registered, byClient, geographic, implementationsByUnit];
