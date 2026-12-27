import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApiError, RateLimitError } from "../../shared/http/api-error.js";
import { cnpjCheckDigits, formatCnpj, hasCnpjShape, isValidCnpj, maskCnpj, normalizeCnpj } from "../../shared/documents/cnpj.js";
import { CnpjLookupService, type CnpjLookupOptions } from "./cnpj-lookup.service.js";
import type { CnpjCompanyData, CnpjProvider, ProviderOutcome } from "./cnpj-lookup.types.js";
import { BrasilApiProvider } from "./providers/brasilapi.provider.js";
import { CnpjaProvider } from "./providers/cnpja.provider.js";
import { cnae, phone, street } from "./providers/normalize.js";

const BB = "00000000000191";

describe("validação de CNPJ", () => {
  it("aceita CNPJ numérico com ou sem máscara", () => {
    assert.equal(isValidCnpj(BB), true);
    assert.equal(isValidCnpj("00.000.000/0001-91"), true);
    assert.equal(normalizeCnpj(" 00.000.000/0001-91 "), BB);
    assert.equal(formatCnpj(BB), "00.000.000/0001-91");
  });

  it("valida o CNPJ alfanumérico pelo exemplo oficial da Receita (12.ABC.345/01DE-35)", () => {
    assert.equal(cnpjCheckDigits("12ABC34501DE"), "35");
    assert.equal(isValidCnpj("12.ABC.345/01DE-35"), true);
    assert.equal(isValidCnpj("12abc34501de35"), true, "minúsculas são normalizadas");
    assert.equal(isValidCnpj("12ABC34501DE36"), false);
  });

  it("recusa incompleto, dígitos errados, repetidos e letras nos dígitos verificadores", () => {
    assert.equal(isValidCnpj("0000000000019"), false);
    assert.equal(isValidCnpj("00000000000192"), false);
    assert.equal(isValidCnpj("11111111111111"), false);
    assert.equal(hasCnpjShape("12ABC34501DEAB"), false);
    assert.equal(isValidCnpj(""), false);
  });

  it("mascara o CNPJ nos logs", () => {
    assert.equal(maskCnpj(BB), "0000**********");
  });
});

describe("normalização dos provedores", () => {
  it("formata CNAE, telefone e logradouro", () => {
    assert.equal(cnae(6422100), "6422-1/00");
    assert.equal(phone("6134939002"), "(61) 3493-9002");
    assert.equal(phone("11987654321"), "(11) 98765-4321");
    assert.equal(phone("123"), null);
    assert.equal(street("QUADRA", "SAUN QUADRA 5"), "QUADRA SAUN QUADRA 5");
    assert.equal(street("RUA", "RUA DAS FLORES"), "RUA DAS FLORES");
  });

  it("BrasilAPI: mapeia os campos e não repassa sócios", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          cnpj: BB,
          razao_social: "BANCO DO BRASIL SA",
          nome_fantasia: "DIRECAO GERAL",
          descricao_situacao_cadastral: "ATIVA",
          data_inicio_atividade: "1966-08-01",
          natureza_juridica: "Sociedade de Economia Mista",
          porte: "DEMAIS",
          cnae_fiscal: 6422100,
          cnae_fiscal_descricao: "Bancos múltiplos, com carteira comercial",
          cnaes_secundarios: [{ codigo: 6499999, descricao: "Outras" }, { codigo: 0, descricao: "" }],
          descricao_tipo_de_logradouro: "QUADRA",
          logradouro: "SAUN QUADRA 5",
          numero: "SN",
          bairro: "ASA NORTE",
          cep: "70040912",
          municipio: "BRASILIA",
          uf: "DF",
          ddd_telefone_1: "6134939002",
          email: null,
          qsa: [{ nome_socio: "PESSOA" }],
        }),
        { status: 200 },
      )) as typeof fetch;
    try {
      const outcome = await new BrasilApiProvider("http://fonte.test").lookup(BB, AbortSignal.timeout(1000));
      assert.equal(outcome.kind, "found");
      if (outcome.kind !== "found") return;
      assert.equal(outcome.data.corporateName, "BANCO DO BRASIL SA");
      assert.equal(outcome.data.address.street, "QUADRA SAUN QUADRA 5");
      assert.equal(outcome.data.address.zipCode, "70040912");
      assert.deepEqual(outcome.data.mainActivity, { code: "6422-1/00", description: "Bancos múltiplos, com carteira comercial" });
      assert.equal(outcome.data.secondaryActivities.length, 1);
      assert.equal(outcome.data.phone, "(61) 3493-9002");
      assert.equal("qsa" in outcome.data, false);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("CNPJá e BrasilAPI tratam 404 como não encontrado e 5xx como falha", async () => {
    const original = globalThis.fetch;
    try {
      globalThis.fetch = (async () => new Response("{}", { status: 404 })) as typeof fetch;
      assert.deepEqual(await new CnpjaProvider("http://fonte.test").lookup(BB, AbortSignal.timeout(1000)), { kind: "not_found" });
      globalThis.fetch = (async () => new Response("{}", { status: 503 })) as typeof fetch;
      assert.deepEqual(await new BrasilApiProvider("http://fonte.test").lookup(BB, AbortSignal.timeout(1000)), { kind: "error", reason: "HTTP 503" });
    } finally {
      globalThis.fetch = original;
    }
  });
});

const sample = (cnpj: string): CnpjCompanyData => ({
  cnpj,
  corporateName: "EMPRESA TESTE LTDA",
  tradeName: null,
  registrationStatus: "ATIVA",
  registrationStatusDate: null,
  openingDate: null,
  legalNature: null,
  companySize: null,
  mainActivity: null,
  secondaryActivities: [],
  address: { zipCode: null, street: null, number: null, complement: null, neighborhood: null, city: null, state: null },
  phone: null,
  email: null,
});

function fakeProvider(name: string, behavior: (cnpj: string, signal: AbortSignal) => Promise<ProviderOutcome>) {
  const calls: string[] = [];
  const provider: CnpjProvider = {
    name,
    label: name,
    lookup: async (cnpj, signal) => {
      calls.push(cnpj);
      return behavior(cnpj, signal);
    },
  };
  return { provider, calls };
}

function options(overrides: Partial<CnpjLookupOptions> = {}): CnpjLookupOptions {
  return { timeoutMs: 50, cacheTtlMs: 60_000, notFoundTtlMs: 60_000, maxCacheEntries: 10, perUserLimit: 5, windowMs: 60_000, now: Date.now, ...overrides };
}

const rejectsCode = (code: string) => (error: unknown) => error instanceof ApiError && error.code === code;

describe("serviço de consulta", () => {
  it("recusa CNPJ inválido ou incompleto sem consultar a fonte", async () => {
    const { provider, calls } = fakeProvider("a", async (cnpj) => ({ kind: "found", data: sample(cnpj) }));
    const service = new CnpjLookupService([provider], options());
    await assert.rejects(service.lookup("00000000000192", "u1"), rejectsCode("CNPJ_INVALID"));
    await assert.rejects(service.lookup("0000000000019", "u1"), rejectsCode("CNPJ_INVALID"));
    assert.equal(calls.length, 0);
  });

  it("consulta com ou sem máscara uma única vez e depois usa o cache", async () => {
    const { provider, calls } = fakeProvider("a", async (cnpj) => ({ kind: "found", data: sample(cnpj) }));
    const service = new CnpjLookupService([provider], options());
    const first = await service.lookup("00.000.000/0001-91", "u1");
    const second = await service.lookup(BB, "u2");
    assert.equal(first.cached, false);
    assert.equal(second.cached, true);
    assert.deepEqual(calls, [BB]);
  });

  it("consultas simultâneas do mesmo CNPJ geram uma só chamada à fonte", async () => {
    const { provider, calls } = fakeProvider("a", async (cnpj) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { kind: "found", data: sample(cnpj) };
    });
    const service = new CnpjLookupService([provider], options());
    const results = await Promise.all([service.lookup(BB, "u1"), service.lookup(BB, "u1"), service.lookup(BB, "u2")]);
    assert.equal(calls.length, 1);
    assert.ok(results.every((result) => result.data.cnpj === BB));
  });

  it("tempo esgotado ou falha na principal: usa a reserva", async () => {
    const slow = fakeProvider("principal", (_cnpj, signal) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    );
    const backup = fakeProvider("reserva", async (cnpj) => ({ kind: "found", data: sample(cnpj) }));
    const service = new CnpjLookupService([slow.provider, backup.provider], options({ timeoutMs: 30 }));
    const result = await service.lookup(BB, "u1");
    assert.equal(result.provider, "reserva");
    assert.equal(slow.calls.length, 1);
  });

  it("todas as fontes indisponíveis: 503 e nada fica em cache", async () => {
    let up = false;
    const { provider, calls } = fakeProvider("a", async (cnpj) => (up ? { kind: "found", data: sample(cnpj) } : { kind: "error", reason: "HTTP 500" }));
    const network = fakeProvider("b", async () => {
      throw new TypeError("fetch failed");
    });
    const service = new CnpjLookupService([provider, network.provider], options());
    await assert.rejects(service.lookup(BB, "u1"), rejectsCode("CNPJ_LOOKUP_UNAVAILABLE"));
    up = true;
    const retry = await service.lookup(BB, "u1");
    assert.equal(retry.cached, false, "tentar novamente consulta a fonte de novo");
    assert.equal(calls.length, 2);
  });

  it("não encontrado: 404 e cache de não encontrado", async () => {
    const { provider, calls } = fakeProvider("a", async () => ({ kind: "not_found" }));
    const service = new CnpjLookupService([provider], options());
    await assert.rejects(service.lookup(BB, "u1"), rejectsCode("CNPJ_NOT_FOUND"));
    await assert.rejects(service.lookup(BB, "u1"), rejectsCode("CNPJ_NOT_FOUND"));
    assert.equal(calls.length, 1);
  });

  it("fontes que não reconhecem o formato (400): tenta a próxima e, se nenhuma reconhecer, não encontrado", async () => {
    const first = fakeProvider("a", async () => ({ kind: "rejected" }));
    const second = fakeProvider("b", async (cnpj) => ({ kind: "found", data: sample(cnpj) }));
    const found = await new CnpjLookupService([first.provider, second.provider], options()).lookup("12ABC34501DE35", "u1");
    assert.equal(found.provider, "b");
    const none = new CnpjLookupService([fakeProvider("a", async () => ({ kind: "rejected" })).provider, fakeProvider("b", async () => ({ kind: "rejected" })).provider], options());
    await assert.rejects(none.lookup("12ABC34501DE35", "u1"), rejectsCode("CNPJ_NOT_FOUND"));
  });

  it("limita consultas à fonte por usuário (cache não conta)", async () => {
    const { provider } = fakeProvider("a", async (cnpj) => ({ kind: "found", data: sample(cnpj) }));
    const service = new CnpjLookupService([provider], options({ perUserLimit: 2 }));
    const valid = ["00000000000191", "12ABC34501DE35", `${"11222333000"}1${cnpjCheckDigits("112223330001")}`];
    await service.lookup(valid[0]!, "u1");
    await service.lookup(valid[1]!, "u1");
    await service.lookup(valid[0]!, "u1");
    await assert.rejects(service.lookup(valid[2]!, "u1"), (error: unknown) => error instanceof RateLimitError);
    await service.lookup(valid[2]!, "u2");
  });
});
