/**
 * Carga do conteúdo inicial da Central de Ajuda (prisma/seed/help-content).
 *
 * Uso (destino explícito obrigatório):
 *   npm run seed:help -- --target demo     → DEMO_DATABASE_URL + DEMO_FILE_STORAGE_PATH
 *   npm run seed:help -- --target default  → DATABASE_URL + FILE_STORAGE_PATH
 *
 * Idempotente: cria só categorias, imagens e artigos que ainda não existem
 * (por slug / chave). Nada é sobrescrito nem apagado: conteúdo editado pelos
 * administradores é preservado. Artigos cujas imagens ainda não existem em
 * ./images são pulados e criados numa próxima execução.
 *
 * --refresh-images: troca o arquivo das capturas do conteúdo inicial que
 * mudaram em ./images (mesmo registro, os artigos continuam apontando para
 * ele). Útil para renovar as capturas depois de mudanças na interface.
 */
import "dotenv/config";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { assertDisposableDatabase } from "../src/shared/database/database-target.js";
import { HELP_ARTICLES, HELP_CATEGORIES, type SeedBlock } from "./seed/help-content/content.js";
import { announceTarget, createSeedClient } from "./seed/runtime.js";

const target = process.argv[process.argv.indexOf("--target") + 1];
if (!process.argv.includes("--target") || !["demo", "default"].includes(target ?? "")) {
  throw new Error("Informe o destino: --target demo ou --target default.");
}

const url = (target === "demo" ? process.env.DEMO_DATABASE_URL : process.env.DATABASE_URL)?.trim();
if (!url) throw new Error(`${target === "demo" ? "DEMO_DATABASE_URL" : "DATABASE_URL"} não definida.`);
if (target === "demo") {
  assertDisposableDatabase(url, "demo", { developmentUrl: process.env.DATABASE_URL, variableName: "DEMO_DATABASE_URL" });
  process.env.FILE_STORAGE_PATH = process.env.DEMO_FILE_STORAGE_PATH?.trim() || "storage-demo";
}
announceTarget("conteúdo da Central de Ajuda", url);
// O armazenamento lê FILE_STORAGE_PATH ao ser importado: importar depois de definir o destino.
process.env.DATABASE_URL = url;
const { fileStorage } = await import("../src/shared/storage/file-storage.service.js");
const { helpContentSchema, contentText } = await import("../src/modules/help/help.content.js");
const { normalizeSearch } = await import("../src/modules/help/help.rules.js");
const { removeStoredFileIfUnreferenced } = await import("../src/shared/storage/file-references.js");
const refreshImages = process.argv.includes("--refresh-images");

const prisma = createSeedClient(url);
const imagesDir = fileURLToPath(new URL("./seed/help-content/images/", import.meta.url));
const AUTHOR = "Conteúdo inicial MEGA";

function imageKeys(blocks: SeedBlock[]) {
  return blocks.flatMap((block) => {
    if (block.type === "image") return [block.image];
    if (block.type === "steps") return block.items.flatMap((item) => (item.image ? [item.image] : []));
    return [];
  });
}

async function imageId(key: string, alt: string, cache: Map<string, string>) {
  const cached = cache.get(key);
  if (cached) return cached;
  const existing = await prisma.helpImage.findUnique({ where: { seedKey: key } });
  if (existing) {
    cache.set(key, existing.id);
    return existing.id;
  }
  const file = path.join(imagesDir, `${key}.jpg`);
  const buffer = await readFile(file);
  const stored = await fileStorage.save("help", { buffer, originalName: `${key}.jpg` });
  const image = await prisma.helpImage.create({
    data: { storageKey: stored.storageKey, fileName: stored.fileName, mimeType: stored.mimeType, sizeBytes: stored.sizeBytes, alt, seedKey: key },
  });
  cache.set(key, image.id);
  return image.id;
}

async function readStored(storageKey: string) {
  const file = await fileStorage.open("help", storageKey);
  const chunks: Buffer[] = [];
  for await (const chunk of file.stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** Substitui o arquivo das capturas que mudaram (mantém o registro e os vínculos). */
async function refreshSeedImages() {
  let refreshed = 0;
  const seeded = await prisma.helpImage.findMany({ where: { seedKey: { not: null } } });
  for (const image of seeded) {
    const file = path.join(imagesDir, `${image.seedKey}.jpg`);
    if (!existsSync(file)) continue;
    const buffer = await readFile(file);
    const current = await readStored(image.storageKey).catch(() => null);
    if (current && current.equals(buffer)) continue;
    const stored = await fileStorage.save("help", { buffer, originalName: `${image.seedKey}.jpg` });
    await prisma.helpImage.update({ where: { id: image.id }, data: { storageKey: stored.storageKey, sizeBytes: stored.sizeBytes, mimeType: stored.mimeType } });
    await removeStoredFileIfUnreferenced("help", image.storageKey);
    refreshed += 1;
  }
  console.info(`[ajuda] capturas atualizadas: ${refreshed}`);
}

async function main() {
  const summary = { categories: 0, images: 0, articles: 0, skipped: [] as string[] };
  if (refreshImages) await refreshSeedImages();

  for (const [index, category] of HELP_CATEGORIES.entries()) {
    const exists = await prisma.helpCategory.findUnique({ where: { slug: category.slug } });
    if (exists) continue;
    await prisma.helpCategory.create({
      data: { ...category, requiredPermission: category.requiredPermission ?? null, sortOrder: (index + 1) * 10 },
    });
    summary.categories += 1;
  }

  const categories = new Map((await prisma.helpCategory.findMany({ select: { id: true, slug: true } })).map((item) => [item.slug, item.id]));
  const cache = new Map<string, string>();
  const imagesBefore = await prisma.helpImage.count({ where: { seedKey: { not: null } } });

  for (const [index, article] of HELP_ARTICLES.entries()) {
    if (await prisma.helpArticle.findUnique({ where: { slug: article.slug }, select: { id: true } })) continue;
    const keys = imageKeys(article.content);
    const missing = keys.filter((key) => !existsSync(path.join(imagesDir, `${key}.jpg`)));
    if (missing.length) {
      summary.skipped.push(`${article.slug} (falta imagem: ${missing.join(", ")})`);
      continue;
    }
    const categoryId = categories.get(article.category);
    if (!categoryId) throw new Error(`Categoria ${article.category} não encontrada.`);

    const blocks = [];
    for (const block of article.content) {
      if (block.type === "image") {
        blocks.push({ type: "image", imageId: await imageId(block.image, block.alt, cache), alt: block.alt, ...(block.caption ? { caption: block.caption } : {}) });
      } else if (block.type === "steps") {
        const items = [];
        for (const step of block.items) {
          items.push({
            title: step.title,
            ...(step.text ? { text: step.text } : {}),
            ...(step.image ? { imageId: await imageId(step.image, step.title, cache) } : {}),
          });
        }
        blocks.push({ type: "steps", items });
      } else {
        blocks.push(block);
      }
    }
    const content = helpContentSchema.parse(blocks);
    await prisma.helpArticle.create({
      data: {
        categoryId,
        slug: article.slug,
        title: article.title,
        summary: article.summary,
        kind: article.kind,
        keywords: article.keywords,
        contextKeys: article.contexts ?? [],
        content,
        searchText: normalizeSearch([article.title, article.summary, article.keywords.join(" "), contentText(content)].join(" ")),
        status: "PUBLISHED",
        publishedAt: new Date(),
        requiredPermission: article.requiredPermission ?? null,
        sortOrder: (index + 1) * 10,
        updatedByName: AUTHOR,
      },
    });
    summary.articles += 1;
  }

  // Relacionados (só entre artigos existentes; não duplica relações já gravadas).
  const ids = new Map((await prisma.helpArticle.findMany({ select: { id: true, slug: true } })).map((item) => [item.slug, item.id]));
  for (const article of HELP_ARTICLES) {
    const articleId = ids.get(article.slug);
    if (!articleId || !article.related?.length) continue;
    if (await prisma.helpArticleRelation.count({ where: { articleId } })) continue;
    const related = article.related.map((slug) => ids.get(slug)).filter((id): id is string => Boolean(id) && id !== articleId);
    if (related.length) {
      await prisma.helpArticleRelation.createMany({ data: related.map((relatedArticleId, sortOrder) => ({ articleId, relatedArticleId, sortOrder })) });
    }
  }

  summary.images = (await prisma.helpImage.count({ where: { seedKey: { not: null } } })) - imagesBefore;
  console.info(`[ajuda] categorias criadas: ${summary.categories}; imagens: ${summary.images}; artigos: ${summary.articles}`);
  if (summary.skipped.length) console.info(`[ajuda] pulados nesta execução:\n  - ${summary.skipped.join("\n  - ")}`);
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
