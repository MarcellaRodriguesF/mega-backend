/**
 * Clientes, unidades, contatos, provedores e conectividades fictícios.
 * Nomes, CNPJs, e-mails (domínio reservado .test) e IPs (faixas de
 * documentação RFC 5737) não correspondem a organizações reais.
 */
import { type DemoContext, fictitiousCnpj } from "./context.js";

export type ProviderKey = "planalto" | "sertao" | "orbita" | "litoral";
export type CompanyKey = "valeVerde" | "ventura" | "horizonte" | "serraAzul" | "lumen";
export type UnitKey = "vv1" | "vv2" | "vv3" | "venSede" | "venBoaVista" | "horCampinas" | "horGuarulhos" | "sa1" | "sa2" | "lumen";

interface Address {
  zipCode: string;
  street: string;
  number: string;
  complement?: string;
  neighborhood: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
}

const PROVIDERS: Record<ProviderKey, { name: string; phone: string; observations: string; contacts: { name: string; role: string; email: string; phone: string; isPrimary: boolean }[] }> = {
  planalto: {
    name: "Fibra Planalto Telecom",
    phone: "6135550100",
    observations: "Provedor fictício de fibra óptica (MG, GO e SP). NOC 24x7.",
    contacts: [
      { name: "Central NOC Planalto", role: "NOC 24x7", email: "noc@fibraplanalto.test", phone: "6135550101", isPrimary: true },
      { name: "Bianca Furtado", role: "Gerente de contas", email: "bianca.furtado@fibraplanalto.test", phone: "61985550102", isPrimary: false },
    ],
  },
  sertao: {
    name: "Conecta Sertão Internet",
    phone: "3835550200",
    observations: "Provedor fictício regional de rádio e 4G (norte de MG e oeste da BA).",
    contacts: [
      { name: "Suporte Conecta Sertão", role: "Suporte técnico", email: "suporte@conectasertao.test", phone: "3835550201", isPrimary: true },
      { name: "Marcos Aurélio Dantas", role: "Comercial", email: "marcos.dantas@conectasertao.test", phone: "38985550202", isPrimary: false },
    ],
  },
  orbita: {
    name: "Órbita Sat Comunicações",
    phone: "1135550300",
    observations: "Provedor fictício de conectividade via satélite para áreas rurais.",
    contacts: [{ name: "Atendimento Órbita Sat", role: "Atendimento corporativo", email: "corporativo@orbitasat.test", phone: "1135550301", isPrimary: true }],
  },
  litoral: {
    name: "Rede Litoral Fibra",
    phone: "2135550400",
    observations: "Provedor fictício de fibra óptica (RJ e SP).",
    contacts: [
      { name: "NOC Rede Litoral", role: "NOC", email: "noc@redelitoral.test", phone: "2135550401", isPrimary: true },
      { name: "Elisa Monteiro", role: "Engenharia de projetos", email: "elisa.monteiro@redelitoral.test", phone: "21985550402", isPrimary: false },
    ],
  },
};

const COMPANIES: Record<CompanyKey, {
  tradeName: string;
  corporateName: string;
  cnpjBase: string;
  observations: string;
  headquarters: Address;
  contacts: { name: string; role: string; email: string; phone: string; isPrimary: boolean }[];
}> = {
  valeVerde: {
    tradeName: "Solaris Vale Verde",
    corporateName: "Solaris Vale Verde Energia Ltda. (fictícia)",
    cnpjBase: "412305670001",
    observations: "Cliente fictício com três usinas fotovoltaicas no norte de Minas Gerais.",
    headquarters: { zipCode: "39400110", street: "Avenida das Palmeiras", number: "1200", complement: "Sala 804", neighborhood: "Centro", city: "Montes Claros", state: "MG", latitude: -16.7286, longitude: -43.8582 },
    contacts: [
      { name: "Patrícia Leme", role: "Comercial — compras", email: "patricia.leme@solarisvaleverde.test", phone: "38985551001", isPrimary: true },
      { name: "Henrique Bastos", role: "Técnico — O&M", email: "henrique.bastos@solarisvaleverde.test", phone: "38985551002", isPrimary: false },
    ],
  },
  ventura: {
    tradeName: "Ventura Agroenergia",
    corporateName: "Ventura Agroenergia S.A. (fictícia)",
    cnpjBase: "537810240001",
    observations: "Cliente fictício do agronegócio com sede urbana e usina em fazenda.",
    headquarters: { zipCode: "75901030", street: "Rua dos Ipês", number: "455", neighborhood: "Jardim Goiás", city: "Rio Verde", state: "GO", latitude: -17.7923, longitude: -50.9192 },
    contacts: [
      { name: "Fábio Rangel", role: "Comercial — diretoria", email: "fabio.rangel@venturaagro.test", phone: "64985552001", isPrimary: true },
      { name: "Aline Couto", role: "Técnica — TI", email: "aline.couto@venturaagro.test", phone: "64985552002", isPrimary: false },
    ],
  },
  horizonte: {
    tradeName: "Horizonte Logística",
    corporateName: "Rede Horizonte Logística e Armazéns Ltda. (fictícia)",
    cnpjBase: "604421880001",
    observations: "Cliente fictício com centros de distribuição em São Paulo.",
    headquarters: { zipCode: "13090500", street: "Rodovia dos Bandeirantes, km 92", number: "s/n", neighborhood: "Distrito Industrial", city: "Campinas", state: "SP", latitude: -22.9056, longitude: -47.0608 },
    contacts: [
      { name: "Rodrigo Saldanha", role: "Comercial — suprimentos", email: "rodrigo.saldanha@horizontelog.test", phone: "19985553001", isPrimary: true },
      { name: "Vanessa Kuroda", role: "Técnica — infraestrutura", email: "vanessa.kuroda@horizontelog.test", phone: "19985553002", isPrimary: false },
    ],
  },
  serraAzul: {
    tradeName: "Cooperativa Serra Azul",
    corporateName: "Cooperativa Serra Azul de Energia Renovável (fictícia)",
    cnpjBase: "715903120001",
    observations: "Cooperativa fictícia de geração distribuída no oeste da Bahia.",
    headquarters: { zipCode: "47600000", street: "Praça da Matriz", number: "38", neighborhood: "Centro", city: "Bom Jesus da Lapa", state: "BA", latitude: -13.2551, longitude: -43.4181 },
    contacts: [
      { name: "Josué Amaral", role: "Comercial — presidência", email: "josue.amaral@coopserraazul.test", phone: "77985554001", isPrimary: true },
      { name: "Cristiane Dorneles", role: "Técnica — operação", email: "cristiane.dorneles@coopserraazul.test", phone: "77985554002", isPrimary: false },
    ],
  },
  lumen: {
    tradeName: "Instituto Lumen",
    corporateName: "Instituto Lumen de Pesquisa Aplicada (fictício)",
    cnpjBase: "826047350001",
    observations: "Cliente fictício com laboratório na serra fluminense.",
    headquarters: { zipCode: "25620000", street: "Estrada da Saudade", number: "910", neighborhood: "Quitandinha", city: "Petrópolis", state: "RJ", latitude: -22.5112, longitude: -43.1779 },
    contacts: [
      { name: "Gabriela Antunes", role: "Comercial — administração", email: "gabriela.antunes@institutolumen.test", phone: "24985555001", isPrimary: true },
      { name: "Leandro Pires", role: "Técnico — laboratório", email: "leandro.pires@institutolumen.test", phone: "24985555002", isPrimary: false },
    ],
  },
};

interface ConnectivitySeed {
  key: string;
  provider: ProviderKey;
  name: string;
  technology: string;
  status: "ACTIVE" | "INACTIVE";
  downloadCapacityMbps: number;
  uploadCapacityMbps: number;
  publicIp: string | null;
  gatewayIp: string | null;
  localIp: string | null;
  slaPercentage: number | null;
  monitoringEnabled: boolean;
  serviceStartOffset: number;
  serviceEndOffset?: number;
  observations: string;
}

export const UNITS: Record<UnitKey, { company: CompanyKey; name: string; type: string; areaType: "URBAN" | "RURAL"; observations: string; address: Address; connectivities: ConnectivitySeed[] }> = {
  vv1: {
    company: "valeVerde", name: "UFV Vale Verde I", type: "PHOTOVOLTAIC_PLANT", areaType: "RURAL",
    observations: "Usina fictícia de 5 MWp. Hoje opera com link 4G de contingência.",
    address: { zipCode: "39440000", street: "Estrada Vicinal JNB-120", number: "km 8", neighborhood: "Zona Rural", city: "Janaúba", state: "MG", latitude: -15.8021, longitude: -43.3089 },
    connectivities: [{ key: "vv1-4g", provider: "sertao", name: "4G contingência", technology: "4G", status: "ACTIVE", downloadCapacityMbps: 30, uploadCapacityMbps: 10, publicIp: "198.51.100.21", gatewayIp: null, localIp: "10.21.0.1", slaPercentage: 95, monitoringEnabled: true, serviceStartOffset: -400, observations: "Link provisório até a ativação da fibra dedicada." }],
  },
  vv2: {
    company: "valeVerde", name: "UFV Vale Verde II", type: "PHOTOVOLTAIC_PLANT", areaType: "RURAL",
    observations: "Usina fictícia de 3 MWp com fibra dedicada ativa.",
    address: { zipCode: "39440000", street: "Estrada Vicinal JNB-120", number: "km 14", neighborhood: "Zona Rural", city: "Janaúba", state: "MG", latitude: -15.8467, longitude: -43.2711 },
    connectivities: [{ key: "vv2-fibra", provider: "planalto", name: "Fibra dedicada 200 Mbps", technology: "Fibra óptica", status: "ACTIVE", downloadCapacityMbps: 200, uploadCapacityMbps: 200, publicIp: "203.0.113.22", gatewayIp: "203.0.113.17", localIp: "10.22.0.1", slaPercentage: 99.5, monitoringEnabled: true, serviceStartOffset: -210, observations: "Ativada em implantação anterior (fora do período da demonstração)." }],
  },
  vv3: {
    company: "valeVerde", name: "UFV Vale Verde III", type: "PHOTOVOLTAIC_PLANT", areaType: "RURAL",
    observations: "Usina fictícia em comissionamento; ainda sem conectividade.",
    address: { zipCode: "39525000", street: "Rodovia MG-401", number: "km 31", neighborhood: "Zona Rural", city: "Nova Porteirinha", state: "MG", latitude: -15.7998, longitude: -43.2944 },
    connectivities: [],
  },
  venSede: {
    company: "ventura", name: "Sede Ventura Agroenergia", type: "SITE_CORPORATIVO", areaType: "URBAN",
    observations: "Escritório central fictício. O rádio antigo foi desativado.",
    address: { zipCode: "75901030", street: "Rua dos Ipês", number: "455", neighborhood: "Jardim Goiás", city: "Rio Verde", state: "GO", latitude: -17.7923, longitude: -50.9192 },
    connectivities: [{ key: "ven-radio", provider: "sertao", name: "Rádio 20 Mbps (desativado)", technology: "Rádio", status: "INACTIVE", downloadCapacityMbps: 20, uploadCapacityMbps: 5, publicIp: "198.51.100.40", gatewayIp: null, localIp: "10.40.0.1", slaPercentage: null, monitoringEnabled: false, serviceStartOffset: -900, serviceEndOffset: -60, observations: "Contrato encerrado; substituição por fibra em implantação." }],
  },
  venBoaVista: {
    company: "ventura", name: "UFV Boa Vista (Fazenda Ventura)", type: "PHOTOVOLTAIC_PLANT", areaType: "RURAL",
    observations: "Usina fictícia em área sem cobertura terrestre; solução prevista via satélite.",
    address: { zipCode: "75915000", street: "Rodovia GO-174", number: "km 52", neighborhood: "Fazenda Boa Vista", city: "Montividiu", state: "GO", latitude: -17.4431, longitude: -51.1752 },
    connectivities: [],
  },
  horCampinas: {
    company: "horizonte", name: "CD Horizonte Campinas", type: "SITE_CORPORATIVO", areaType: "URBAN",
    observations: "Centro de distribuição fictício em expansão.",
    address: { zipCode: "13069300", street: "Rua Industrial Norte", number: "800", neighborhood: "Parque Industrial", city: "Campinas", state: "SP", latitude: -22.8531, longitude: -47.0453 },
    connectivities: [],
  },
  horGuarulhos: {
    company: "horizonte", name: "CD Horizonte Guarulhos", type: "SITE_CORPORATIVO", areaType: "URBAN",
    observations: "Centro de distribuição fictício; link redundante em implantação.",
    address: { zipCode: "07220000", street: "Avenida das Indústrias", number: "2500", complement: "Galpão 3", neighborhood: "Cumbica", city: "Guarulhos", state: "SP", latitude: -23.4401, longitude: -46.4719 },
    connectivities: [{ key: "hor-gru-fibra", provider: "planalto", name: "Fibra principal 500 Mbps", technology: "Fibra óptica", status: "ACTIVE", downloadCapacityMbps: 500, uploadCapacityMbps: 500, publicIp: "203.0.113.60", gatewayIp: "203.0.113.57", localIp: "10.60.0.1", slaPercentage: 99.7, monitoringEnabled: true, serviceStartOffset: -320, observations: "Link principal; redundância contratada com outro provedor." }],
  },
  sa1: {
    company: "serraAzul", name: "UFV Serra Azul I", type: "PHOTOVOLTAIC_PLANT", areaType: "RURAL",
    observations: "Usina fictícia de 2,5 MWp com rádio enlace; backup 4G em planejamento.",
    address: { zipCode: "47600000", street: "Estrada da Lagoa Grande", number: "km 6", neighborhood: "Zona Rural", city: "Bom Jesus da Lapa", state: "BA", latitude: -13.2894, longitude: -43.3726 },
    connectivities: [{ key: "sa1-radio", provider: "sertao", name: "Rádio enlace 50 Mbps", technology: "Rádio", status: "ACTIVE", downloadCapacityMbps: 50, uploadCapacityMbps: 20, publicIp: "198.51.100.81", gatewayIp: null, localIp: "10.81.0.1", slaPercentage: 97, monitoringEnabled: true, serviceStartOffset: -150, observations: "Enlace principal." }],
  },
  sa2: {
    company: "serraAzul", name: "UFV Serra Azul II", type: "PHOTOVOLTAIC_PLANT", areaType: "RURAL",
    observations: "Usina fictícia; enlace de rádio em implantação com previsão revisada.",
    address: { zipCode: "47600000", street: "Estrada da Lagoa Grande", number: "km 19", neighborhood: "Zona Rural", city: "Bom Jesus da Lapa", state: "BA", latitude: -13.3312, longitude: -43.3051 },
    connectivities: [],
  },
  lumen: {
    company: "lumen", name: "Laboratório Lumen Petrópolis", type: "SITE_CORPORATIVO", areaType: "URBAN",
    observations: "Laboratório fictício. Projeto de conectividade cancelado pelo cliente.",
    address: { zipCode: "25651000", street: "Estrada da Saudade", number: "910", neighborhood: "Quitandinha", city: "Petrópolis", state: "RJ", latitude: -22.5112, longitude: -43.1779 },
    connectivities: [{ key: "lumen-fibra", provider: "litoral", name: "Fibra compartilhada 100 Mbps", technology: "Fibra óptica", status: "ACTIVE", downloadCapacityMbps: 100, uploadCapacityMbps: 50, publicIp: "203.0.113.90", gatewayIp: "203.0.113.89", localIp: "10.90.0.1", slaPercentage: 98, monitoringEnabled: false, serviceStartOffset: -500, observations: "Link existente mantido após o cancelamento da implantação." }],
  },
};

export interface DemoOrganizations {
  companies: Record<CompanyKey, { id: string; tradeName: string }>;
  providers: Record<ProviderKey, { id: string; name: string }>;
  units: Record<UnitKey, { id: string; name: string; companyId: string; companyTradeName: string; address: Address; activeProvider: { id: string; name: string } | null }>;
}

export async function seedOrganizations(ctx: DemoContext): Promise<DemoOrganizations> {
  const { prisma } = ctx;
  const providers = {} as DemoOrganizations["providers"];
  for (const [key, provider] of Object.entries(PROVIDERS) as [ProviderKey, (typeof PROVIDERS)[ProviderKey]][]) {
    const id = ctx.id(`provider:${key}`);
    providers[key] = { id, name: provider.name };
    await ctx.once("provider", id, () =>
      prisma.provider.create({ data: { id, name: provider.name, phone: provider.phone, status: "ACTIVE", observations: provider.observations, createdAt: ctx.at(-720, 10) } }),
    );
    for (const [index, contact] of provider.contacts.entries()) {
      const contactId = ctx.id(`provider-contact:${key}:${index}`);
      await ctx.once("providerContact", contactId, () => prisma.providerContact.create({ data: { id: contactId, providerId: id, ...contact } }));
    }
  }

  const companies = {} as DemoOrganizations["companies"];
  for (const [key, company] of Object.entries(COMPANIES) as [CompanyKey, (typeof COMPANIES)[CompanyKey]][]) {
    const id = ctx.id(`company:${key}`);
    companies[key] = { id, tradeName: company.tradeName };
    await ctx.once("company", id, () =>
      prisma.company.create({
        data: {
          id,
          tradeName: company.tradeName,
          corporateName: company.corporateName,
          cnpj: fictitiousCnpj(company.cnpjBase),
          relationshipStage: "CUSTOMER",
          status: "ACTIVE",
          observations: company.observations,
          createdAt: ctx.at(-540, 11),
        },
      }),
    );
    const addressId = ctx.id(`company-address:${key}:hq`);
    await ctx.once("companyAddress", addressId, () =>
      prisma.companyAddress.create({
        data: { id: addressId, companyId: id, name: "Sede", type: "HEADQUARTERS", isPrimary: true, ...company.headquarters },
      }),
    );
    for (const [index, contact] of company.contacts.entries()) {
      const contactId = ctx.id(`company-contact:${key}:${index}`);
      await ctx.once("companyContact", contactId, () =>
        prisma.companyContact.create({ data: { id: contactId, companyId: id, ...contact, whatsapp: contact.phone } }),
      );
    }
  }

  const units = {} as DemoOrganizations["units"];
  for (const [key, unit] of Object.entries(UNITS) as [UnitKey, (typeof UNITS)[UnitKey]][]) {
    const id = ctx.id(`unit:${key}`);
    const company = companies[unit.company];
    const active = unit.connectivities.find((item) => item.status === "ACTIVE");
    units[key] = {
      id,
      name: unit.name,
      companyId: company.id,
      companyTradeName: company.tradeName,
      address: unit.address,
      activeProvider: active ? providers[active.provider] : null,
    };
    await ctx.once("unit", id, () =>
      prisma.unit.create({
        data: { id, companyId: company.id, name: unit.name, type: unit.type, status: "ACTIVE", observations: unit.observations, createdAt: ctx.at(-500, 14) },
      }),
    );
    const { latitude, longitude, ...address } = unit.address;
    const unitAddressId = ctx.id(`unit-address:${key}`);
    await ctx.once("unitAddress", unitAddressId, () =>
      prisma.unitAddress.create({ data: { id: unitAddressId, unitId: id, ...address, latitude, longitude, areaType: unit.areaType } }),
    );
    for (const connectivity of unit.connectivities) {
      const connectivityId = ctx.id(`connectivity:${connectivity.key}`);
      await ctx.once("unitConnectivity", connectivityId, () =>
        prisma.unitConnectivity.create({
          data: {
            id: connectivityId,
            unitId: id,
            providerId: providers[connectivity.provider].id,
            name: connectivity.name,
            technology: connectivity.technology,
            status: connectivity.status,
            downloadCapacityMbps: connectivity.downloadCapacityMbps,
            uploadCapacityMbps: connectivity.uploadCapacityMbps,
            publicIp: connectivity.publicIp,
            gatewayIp: connectivity.gatewayIp,
            localIp: connectivity.localIp,
            slaPercentage: connectivity.slaPercentage,
            monitoringEnabled: connectivity.monitoringEnabled,
            serviceStartDate: ctx.day(connectivity.serviceStartOffset),
            serviceEndDate: connectivity.serviceEndOffset === undefined ? null : ctx.day(connectivity.serviceEndOffset),
            observations: connectivity.observations,
          },
        }),
      );
    }
  }

  return { companies, providers, units };
}
