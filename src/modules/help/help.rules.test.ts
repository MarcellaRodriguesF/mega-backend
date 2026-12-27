import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { contentImageIds, contentText, helpContentSchema } from "./help.content.js";
import { canSee, normalizeSearch, scoreArticle, searchTerms, slugify } from "./help.rules.js";

describe("busca da Central de Ajuda", () => {
  it("normaliza acentos e caixa e ignora palavras vazias", () => {
    assert.equal(normalizeSearch("Implantação  Ação!"), "implantacao acao");
    assert.deepEqual(searchTerms("Como cadastrar uma implantação?"), ["cadastrar", "implantacao"]);
    assert.equal(slugify("Como criar uma implantação"), "como-criar-uma-implantacao");
  });

  it("título vale mais que conteúdo; todos os termos precisam aparecer; plural ≈ singular", () => {
    const base = { summary: "", keywords: [] as string[] };
    const inTitle = scoreArticle({ ...base, title: "Como abrir um chamado", searchText: "" }, searchTerms("abrir chamados"));
    const inBody = scoreArticle({ ...base, title: "Outro", searchText: normalizeSearch("para abrir um chamado clique") }, searchTerms("abrir chamado"));
    assert.ok(inTitle > inBody && inBody > 0);
    assert.equal(scoreArticle({ ...base, title: "Abrir", searchText: "" }, searchTerms("abrir relatorio")), 0);
    assert.ok(scoreArticle({ ...base, title: "Implantações", searchText: "" }, searchTerms("implantacao")) > 0);
  });

  it("visibilidade exige todas as permissões informadas", () => {
    const codes = new Set(["OCCURRENCES_ACCESS"]);
    assert.equal(canSee(codes, null, undefined), true);
    assert.equal(canSee(codes, "OCCURRENCES_ACCESS"), true);
    assert.equal(canSee(codes, "OCCURRENCES_ACCESS", "HELP_MANAGE"), false);
  });
});

describe("conteúdo em blocos", () => {
  it("aceita links internos e https; recusa outros esquemas", () => {
    assert.equal(helpContentSchema.safeParse([{ type: "paragraph", text: "[ok](/tickets) e [doc](https://exemplo.com)" }]).success, true);
    assert.equal(helpContentSchema.safeParse([{ type: "paragraph", text: "[x](javascript:alert(1))" }]).success, false);
    assert.equal(helpContentSchema.safeParse([{ type: "paragraph", text: "[x](//evil.com)" }]).success, false);
    assert.equal(helpContentSchema.safeParse([{ type: "script", text: "x" }]).success, false);
  });

  it("extrai texto para busca e as imagens usadas", () => {
    const blocks = helpContentSchema.parse([
      { type: "paragraph", text: "Clique em **Salvar** no [formulário](/x)." },
      { type: "steps", items: [{ title: "Passo", imageId: "11111111-1111-4111-8111-111111111111" }] },
      { type: "image", imageId: "22222222-2222-4222-8222-222222222222", alt: "Tela" },
    ]);
    assert.match(contentText(blocks), /Clique em Salvar no formulário\./);
    assert.deepEqual(contentImageIds(blocks), ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]);
  });
});
