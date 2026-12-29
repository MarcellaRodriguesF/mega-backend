import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { diffFields, isSensitiveKey, normalizeAuditValue, permissionDelta, snapshotFields } from "./audit.diff.js";
import { companyAuditView, COMPANY_AUDIT_FIELDS, unitAuditView, UNIT_AUDIT_FIELDS } from "./audit.views.js";
import { listAuditLogsSchema } from "./audit.schemas.js";

describe("auditoria: diferenças registradas", () => {
  it("registra só os campos listados que mudaram", () => {
    const changes = diffFields(
      { name: "Ana", email: "a@x.com", status: "ACTIVE", lastLoginAt: new Date("2026-01-01") },
      { name: "Ana Souza", email: "a@x.com", status: "INACTIVE", lastLoginAt: new Date("2026-02-01") },
      ["name", "email", "status"],
    );
    assert.deepEqual(changes, {
      name: { from: "Ana", to: "Ana Souza" },
      status: { from: "ACTIVE", to: "INACTIVE" },
    });
  });

  it("retorna null quando nada mudou e trata undefined como null", () => {
    assert.equal(diffFields({ phone: null }, { phone: undefined }, ["phone"]), null);
  });

  it("nunca registra senha, hash ou token, nem se listados por engano", () => {
    const changes = diffFields(
      { passwordHash: "old", password: "x", resetToken: "t", name: "A" },
      { passwordHash: "new", password: "y", resetToken: "u", name: "B" },
      ["passwordHash", "password", "resetToken", "name"],
    );
    assert.deepEqual(changes, { name: { from: "A", to: "B" } });
    assert.equal(isSensitiveKey("passwordHash"), true);
    assert.equal(isSensitiveKey("address"), false);
    assert.deepEqual(normalizeAuditValue({ city: "X", tokenHash: "secreto" }), { city: "X" });
  });

  it("normaliza datas e decimais em JSON estável", () => {
    const decimalLike = { constructor: { name: "Decimal" }, toJSON: () => "99.50" };
    assert.equal(normalizeAuditValue(new Date("2026-03-04T05:06:07.000Z")), "2026-03-04T05:06:07.000Z");
    assert.equal(normalizeAuditValue(decimalLike), "99.50");
  });

  it("criação e exclusão registram o estado completo a partir de/para nulo", () => {
    assert.deepEqual(snapshotFields({ name: "P1", status: "ACTIVE" }, ["name", "status"], "created"), {
      name: { from: null, to: "P1" },
      status: { from: null, to: "ACTIVE" },
    });
    assert.deepEqual(snapshotFields({ name: "P1" }, ["name"], "deleted"), { name: { from: "P1", to: null } });
  });

  it("aponta permissões adicionadas e removidas", () => {
    assert.deepEqual(permissionDelta(["B", "A", "C"], ["C", "D", "A"]), { added: ["D"], removed: ["B"] });
  });
});

describe("auditoria: visões dos cadastros", () => {
  it("empresa usa o endereço principal e ignora relações carregadas", () => {
    const base = {
      corporateName: "Razão",
      tradeName: "Fantasia",
      cnpj: "11222333000181",
      relationshipStage: "CLIENT",
      status: "ACTIVE",
      observations: null,
      contacts: [{ email: "contato@x.com" }],
      addresses: [
        { isPrimary: false, city: "Antiga", createdAt: new Date("2026-01-01") },
        { isPrimary: true, city: "Uberaba", createdAt: new Date("2026-02-01") },
      ],
    };
    const view = companyAuditView(base);
    assert.equal((view?.address as { city: string }).city, "Uberaba");
    assert.equal("contacts" in (view ?? {}), false);

    const changes = diffFields(view, companyAuditView({ ...base, addresses: [{ isPrimary: true, city: "Araxá" }] }), COMPANY_AUDIT_FIELDS);
    assert.deepEqual(Object.keys(changes ?? {}), ["address"]);
  });

  it("sem endereço principal, usa o mais antigo", () => {
    const view = companyAuditView({
      addresses: [
        { isPrimary: false, city: "Nova", createdAt: new Date("2026-05-01") },
        { isPrimary: false, city: "Antiga", createdAt: new Date("2026-01-01") },
      ],
    });
    assert.equal((view?.address as { city: string }).city, "Antiga");
  });

  it("unidade compara endereço e empresa", () => {
    const before = unitAuditView({ companyId: "c1", name: "UFV 1", address: { city: "A", areaType: "RURAL" } });
    const after = unitAuditView({ companyId: "c2", name: "UFV 1", address: { city: "A", areaType: "URBAN" } });
    assert.deepEqual(Object.keys(diffFields(before, after, UNIT_AUDIT_FIELDS) ?? {}).sort(), ["address", "companyId"]);
  });
});

describe("auditoria: filtros da consulta", () => {
  it("aplica padrões de paginação e ignora filtros vazios", () => {
    const query = listAuditLogsSchema.parse({ entityType: "", page: "2" });
    assert.equal(query.page, 2);
    assert.equal(query.pageSize, 25);
    assert.equal(query.entityType, undefined);
  });

  it("recusa entidade desconhecida, tamanho de página excessivo e período invertido", () => {
    assert.equal(listAuditLogsSchema.safeParse({ entityType: "TICKET" }).success, false);
    assert.equal(listAuditLogsSchema.safeParse({ pageSize: "500" }).success, false);
    assert.equal(listAuditLogsSchema.safeParse({ from: "2026-02-01", to: "2026-01-01" }).success, false);
  });
});
