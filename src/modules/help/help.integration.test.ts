// Banco descartável obrigatório: redireciona DATABASE_URL para TEST_DATABASE_URL.
import "../../test/integration-database.js";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { after, before, describe, it } from "node:test";

/**
 * Central de Ajuda (mega_test): leitura por todos os autenticados com
 * visibilidade por permissão, rascunhos só para quem gerencia, ciclo de
 * publicação, exclusão restrita, conteúdo seguro, busca, ajuda contextual,
 * imagens e categorias. Arquivos vão para um diretório temporário.
 */
const storageDir = await mkdtemp(path.join(tmpdir(), "mega-help-"));
process.env.FILE_STORAGE_PATH = storageDir;
process.env.CORS_ORIGINS = "http://frontend.help.test";

const { prisma } = await import("../../database/prisma.js");
const { signAccessToken } = await import("../auth/auth.tokens.js");

const suffix = `help-${Date.now()}`;
type Actor = { id: string; accessProfileId: string };
const actors = {} as Record<"manager" | "reader" | "tickets", Actor>;
const created = { users: [] as string[], profiles: [] as string[], categories: [] as string[] };
let server: Server;
let base = "";

async function makeActor(key: keyof typeof actors, codes: string[]) {
  const permissions = await prisma.permission.findMany({ where: { code: { in: codes } } });
  assert.equal(permissions.length, codes.length, `permissões no catálogo (migration aplicada): ${codes.join(", ")}`);
  const profile = await prisma.accessProfile.create({
    data: { name: `${key} ${suffix}`, profilePermissions: { create: permissions.map((item) => ({ permissionId: item.id })) } },
  });
  created.profiles.push(profile.id);
  const user = await prisma.user.create({ data: { email: `${key}.${suffix}@mega.local`, name: `${key} ${suffix}`, passwordHash: "x", accessProfileId: profile.id } });
  created.users.push(user.id);
  actors[key] = { id: user.id, accessProfileId: profile.id };
}

async function http(actor: Actor, method: string, url: string, body?: unknown) {
  const session = await prisma.authSession.create({
    data: { userId: actor.id, currentTokenHash: `${suffix}-${Math.random()}`, expiresAt: new Date(Date.now() + 600_000) },
  });
  const token = signAccessToken({ userId: actor.id, sessionId: session.id, accessProfileId: actor.accessProfileId });
  const isForm = body instanceof FormData;
  const res = await fetch(`${base}/api/v1${url}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body && !isForm ? { "content-type": "application/json" } : {}) },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  });
  const type = res.headers.get("content-type") ?? "";
  if (type.startsWith("image/")) return { status: res.status, data: null, code: undefined, bytes: Buffer.from(await res.arrayBuffer()) };
  const json = (await res.json().catch(() => ({}))) as { data?: any; error?: { code?: string } };
  return { status: res.status, data: json.data, code: json.error?.code, bytes: null as Buffer | null };
}

/** PNG válido mínimo (1×1). */
function png() {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buffer: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buffer) c = table[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const typed = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(typed));
    return Buffer.concat([length, typed, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, 255, 255, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

let categoryId = "";
let restrictedCategoryId = "";

const article = (overrides: Record<string, unknown> = {}) => ({
  categoryId,
  title: `Como abrir um chamado ${suffix}`,
  summary: "Registre uma ocorrência do cliente.",
  kind: "TUTORIAL",
  keywords: ["ocorrência", "suporte"],
  contextKeys: [`tickets-${suffix}`.slice(0, 60)],
  content: [
    { type: "paragraph", text: "Acesse **Chamados** e clique em [Novo chamado](/tickets/new)." },
    { type: "steps", items: [{ title: "Preencha cliente e motivo" }] },
  ],
  ...overrides,
});

before(async () => {
  await makeActor("manager", ["HELP_MANAGE"]);
  await makeActor("reader", ["DASHBOARD_ACCESS"]);
  await makeActor("tickets", ["OCCURRENCES_ACCESS"]);
  const { app } = await import("../../app.js");
  server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  try {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.helpArticle.deleteMany({ where: { categoryId: { in: created.categories } } });
    await prisma.helpCategory.deleteMany({ where: { id: { in: created.categories } } });
    await prisma.helpImage.deleteMany({ where: { createdById: { in: created.users } } });
    await prisma.authSession.deleteMany({ where: { userId: { in: created.users } } });
    await prisma.user.deleteMany({ where: { id: { in: created.users } } });
    await prisma.profilePermission.deleteMany({ where: { accessProfileId: { in: created.profiles } } });
    await prisma.accessProfile.deleteMany({ where: { id: { in: created.profiles } } });
  } finally {
    await prisma.$disconnect();
    await rm(storageDir, { recursive: true, force: true });
  }
});

describe("administração e permissões", () => {
  it("só HELP_MANAGE administra; leitura é de qualquer autenticado", async () => {
    assert.equal((await http(actors.reader, "GET", "/help/admin/articles")).status, 403);
    assert.equal((await http(actors.reader, "POST", "/help/admin/categories", { title: "X" })).status, 403);
    assert.equal((await http(actors.reader, "GET", "/help")).status, 200);
  });

  it("cria categorias (inclusive restrita a um módulo) e recusa slug repetido", async () => {
    const open = await http(actors.manager, "POST", "/help/admin/categories", { title: `Chamados ${suffix}`, icon: "tickets" });
    assert.equal(open.status, 201);
    const mine = open.data.find((item: { slug: string }) => item.slug.endsWith(suffix));
    categoryId = mine.id;
    created.categories.push(categoryId);
    const restricted = await http(actors.manager, "POST", "/help/admin/categories", { title: `Restrita ${suffix}`, requiredPermission: "OCCURRENCES_ACCESS" });
    restrictedCategoryId = restricted.data.find((item: { slug: string }) => item.slug === `restrita-${suffix}`).id;
    created.categories.push(restrictedCategoryId);
    assert.equal((await http(actors.manager, "POST", "/help/admin/categories", { title: `Chamados ${suffix}` })).code, "HELP_CATEGORY_SLUG_TAKEN");
  });
});

describe("ciclo do artigo", () => {
  let articleId = "";
  let slug = "";

  it("cria como rascunho; rascunho não aparece para leitores, mas sim para quem gerencia", async () => {
    const created = await http(actors.manager, "POST", "/help/admin/articles", article());
    assert.equal(created.status, 201);
    assert.equal(created.data.status, "DRAFT");
    articleId = created.data.id;
    slug = created.data.slug;
    assert.equal(slug, `como-abrir-um-chamado-${suffix}`);
    assert.equal((await http(actors.reader, "GET", `/help/articles/${slug}`)).status, 404);
    const preview = await http(actors.manager, "GET", `/help/articles/${slug}`);
    assert.equal(preview.status, 200);
    assert.equal(preview.data.status, "DRAFT");
  });

  it("recusa link inseguro no conteúdo e slug repetido", async () => {
    const unsafe = await http(actors.manager, "POST", "/help/admin/articles", article({ title: `Outro ${suffix}`, content: [{ type: "paragraph", text: "[clique](javascript:alert(1))" }] }));
    assert.equal(unsafe.status, 422);
    const dup = await http(actors.manager, "POST", "/help/admin/articles", article({ slug }));
    assert.equal(dup.code, "HELP_SLUG_TAKEN");
  });

  it("publica: aparece na categoria, na busca (sem acento e com plural) e na ajuda contextual", async () => {
    const published = await http(actors.manager, "POST", `/help/admin/articles/${articleId}/publish`);
    assert.equal(published.data.status, "PUBLISHED");
    const category = await http(actors.reader, "GET", `/help/categories/chamados-${suffix}`);
    assert.equal(category.data.articles.length, 1);
    const search = await http(actors.reader, "GET", `/help/search?q=${encodeURIComponent("Como abrir chamados")}`);
    assert.ok(search.data.results.some((item: { slug: string }) => item.slug === slug));
    const byKeyword = await http(actors.reader, "GET", `/help/search?q=ocorrencia`);
    assert.ok(byKeyword.data.results.some((item: { slug: string }) => item.slug === slug), "palavra-chave sem acento");
    const context = await http(actors.reader, "GET", `/help/context/${`tickets-${suffix}`.slice(0, 60)}`);
    assert.equal(context.data.primary.slug, slug);
  });

  it("publicado não pode ser excluído; arquivar tira da Central e restaurar volta a rascunho", async () => {
    assert.equal((await http(actors.manager, "DELETE", `/help/admin/articles/${articleId}`)).code, "HELP_ARTICLE_DELETE_CONFLICT");
    assert.equal((await http(actors.manager, "POST", `/help/admin/articles/${articleId}/archive`)).data.status, "ARCHIVED");
    assert.equal((await http(actors.reader, "GET", `/help/articles/${slug}`)).status, 404);
    assert.equal((await http(actors.manager, "POST", `/help/admin/articles/${articleId}/restore`)).data.status, "DRAFT");
    assert.equal((await http(actors.manager, "POST", `/help/admin/articles/${articleId}/restore`)).code, "HELP_ARTICLE_STATUS_CONFLICT");
    // Já foi publicado uma vez: continua sem exclusão definitiva.
    assert.equal((await http(actors.manager, "DELETE", `/help/admin/articles/${articleId}`)).code, "HELP_ARTICLE_DELETE_CONFLICT");
  });

  it("rascunho nunca publicado pode ser excluído", async () => {
    const draft = await http(actors.manager, "POST", "/help/admin/articles", article({ title: `Rascunho ${suffix}`, contextKeys: [] }));
    assert.equal((await http(actors.manager, "DELETE", `/help/admin/articles/${draft.data.id}`)).status, 200);
    assert.equal((await http(actors.manager, "GET", `/help/admin/articles/${draft.data.id}`)).status, 404);
  });
});

describe("visibilidade, relacionados e imagens", () => {
  it("categoria restrita só aparece para quem tem a permissão do módulo", async () => {
    const restricted = await http(actors.manager, "POST", "/help/admin/articles", article({ categoryId: restrictedCategoryId, title: `Restrito ${suffix}`, contextKeys: [] }));
    await http(actors.manager, "POST", `/help/admin/articles/${restricted.data.id}/publish`);
    assert.equal((await http(actors.reader, "GET", `/help/articles/${restricted.data.slug}`)).status, 404);
    assert.equal((await http(actors.tickets, "GET", `/help/articles/${restricted.data.slug}`)).status, 200);
    const home = await http(actors.reader, "GET", "/help");
    assert.ok(!home.data.categories.some((item: { slug: string }) => item.slug === `restrita-${suffix}`));
    const search = await http(actors.reader, "GET", `/help/search?q=${encodeURIComponent(`Restrito ${suffix}`)}`);
    assert.ok(!search.data.results.some((item: { slug: string }) => item.slug === restricted.data.slug), "busca respeita permissão");
  });

  it("relacionados manuais e recomendados da mesma categoria", async () => {
    const a = await http(actors.manager, "POST", "/help/admin/articles", article({ title: `Relacionado A ${suffix}`, contextKeys: [] }));
    const b = await http(actors.manager, "POST", "/help/admin/articles", article({ title: `Relacionado B ${suffix}`, contextKeys: [], relatedArticleIds: [a.data.id] }));
    await http(actors.manager, "POST", `/help/admin/articles/${a.data.id}/publish`);
    await http(actors.manager, "POST", `/help/admin/articles/${b.data.id}/publish`);
    const view = await http(actors.reader, "GET", `/help/articles/${b.data.slug}`);
    assert.deepEqual(view.data.related.map((item: { id: string }) => item.id), [a.data.id]);
    assert.ok(!view.data.recommended.some((item: { id: string }) => item.id === a.data.id || item.id === b.data.id));
  });

  it("envia imagem PNG, usa no conteúdo e serve para leitores; recusa imagem inexistente", async () => {
    const form = new FormData();
    form.append("file", new Blob([png()], { type: "image/png" }), "tela.png");
    form.append("alt", "Tela de teste");
    const upload = await http(actors.manager, "POST", "/help/admin/images", form);
    assert.equal(upload.status, 201);
    const withImage = await http(actors.manager, "POST", "/help/admin/articles", article({ title: `Com imagem ${suffix}`, contextKeys: [], content: [{ type: "image", imageId: upload.data.id, alt: "Tela" }] }));
    assert.equal(withImage.status, 201);
    const served = await http(actors.reader, "GET", `/help/images/${upload.data.id}`);
    assert.equal(served.status, 200);
    assert.equal(served.bytes?.subarray(1, 4).toString(), "PNG");
    const missing = await http(actors.manager, "POST", "/help/admin/articles", article({ title: `Sem imagem ${suffix}`, contextKeys: [], content: [{ type: "image", imageId: "00000000-0000-4000-8000-000000000000", alt: "x" }] }));
    assert.equal(missing.code, "HELP_IMAGE_NOT_FOUND");
  });

  it("categorias: reordenar exige todas; excluir só vazia", async () => {
    assert.equal((await http(actors.manager, "POST", "/help/admin/categories/reorder", { ids: [categoryId] })).code, "HELP_CATEGORY_REORDER_INVALID");
    assert.equal((await http(actors.manager, "DELETE", `/help/admin/categories/${categoryId}`)).code, "HELP_CATEGORY_NOT_EMPTY");
  });
});
