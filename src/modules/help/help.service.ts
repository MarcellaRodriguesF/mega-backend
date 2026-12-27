import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../database/prisma.js";
import { ApiError } from "../../shared/http/api-error.js";
import { buildContentDisposition } from "../../shared/storage/content-disposition.js";
import { inspectFile } from "../../shared/storage/file-signature.js";
import { fileStorage } from "../../shared/storage/file-storage.service.js";
import type { IncomingStoredFile } from "../../shared/storage/storage.types.js";
import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { permissionCodesOf, type Actor } from "../activities/activities.authorization.js";
import { contentImageIds, contentText, helpContentSchema, type HelpBlock } from "./help.content.js";
import { canSee, normalizeSearch, scoreArticle, searchTerms, slugify } from "./help.rules.js";
import type { AdminListQuery, ArticleInput, CategoryInput } from "./help.schemas.js";

export const HELP_IMAGE_CONTEXT = "help" as const;
const IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg"]);

const summarySelect = {
  id: true,
  slug: true,
  title: true,
  summary: true,
  kind: true,
  status: true,
  sortOrder: true,
  requiredPermission: true,
  updatedAt: true,
  category: { select: { id: true, slug: true, title: true, requiredPermission: true, isActive: true } },
} satisfies Prisma.HelpArticleSelect;

type ArticleSummaryRow = Prisma.HelpArticleGetPayload<{ select: typeof summarySelect }>;

function presentSummary(row: ArticleSummaryRow) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    kind: row.kind,
    status: row.status,
    updatedAt: row.updatedAt.toISOString(),
    category: { slug: row.category.slug, title: row.category.title },
  };
}

function notFound(): never {
  throw new ApiError("Artigo não encontrado ou sem acesso para o seu perfil.", 404, "HELP_ARTICLE_NOT_FOUND");
}

export class HelpService {
  private async access(actor: Actor) {
    const codes = await permissionCodesOf(actor);
    return { codes, canManage: codes.has(PERMISSIONS.HELP_MANAGE) };
  }

  private visible(codes: ReadonlySet<string>, row: { requiredPermission: string | null; category: { requiredPermission: string | null; isActive: boolean } }) {
    return row.category.isActive && canSee(codes, row.category.requiredPermission, row.requiredPermission);
  }

  private async publishedVisible(codes: ReadonlySet<string>, where: Prisma.HelpArticleWhereInput = {}) {
    const rows = await prisma.helpArticle.findMany({
      where: { AND: [{ status: "PUBLISHED" }, where] },
      select: summarySelect,
      orderBy: [{ sortOrder: "asc" }, { title: "asc" }],
    });
    return rows.filter((row) => this.visible(codes, row));
  }

  // -------------------------------------------------------------------
  // Leitura (todos os autenticados, conforme permissões)
  // -------------------------------------------------------------------

  async home(actor: Actor) {
    const { codes, canManage } = await this.access(actor);
    const [categories, articles] = await Promise.all([
      prisma.helpCategory.findMany({ where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { title: "asc" }] }),
      this.publishedVisible(codes),
    ]);
    const counts = new Map<string, number>();
    articles.forEach((article) => counts.set(article.category.id, (counts.get(article.category.id) ?? 0) + 1));
    return {
      canManage,
      categories: categories
        .filter((category) => canSee(codes, category.requiredPermission))
        .map((category) => ({
          slug: category.slug,
          title: category.title,
          description: category.description,
          icon: category.icon,
          articleCount: counts.get(category.id) ?? 0,
        })),
      quickStart: articles.filter((article) => article.kind === "GUIDE").slice(0, 6).map(presentSummary),
      flows: articles.filter((article) => article.kind === "FLOW").slice(0, 4).map(presentSummary),
      faqs: articles.filter((article) => article.kind === "FAQ").slice(0, 4).map(presentSummary),
      totalArticles: articles.length,
    };
  }

  async category(slug: string, actor: Actor) {
    const { codes } = await this.access(actor);
    const category = await prisma.helpCategory.findUnique({ where: { slug } });
    if (!category || !category.isActive || !canSee(codes, category.requiredPermission)) {
      throw new ApiError("Categoria não encontrada ou sem acesso para o seu perfil.", 404, "HELP_CATEGORY_NOT_FOUND");
    }
    const articles = await this.publishedVisible(codes, { categoryId: category.id });
    return {
      slug: category.slug,
      title: category.title,
      description: category.description,
      icon: category.icon,
      articles: articles.map(presentSummary),
    };
  }

  async article(slug: string, actor: Actor) {
    const { codes, canManage } = await this.access(actor);
    const article = await prisma.helpArticle.findUnique({
      where: { slug },
      include: {
        category: true,
        relatedTo: { orderBy: { sortOrder: "asc" }, include: { related: { select: summarySelect } } },
      },
    });
    if (!article) notFound();
    // Quem gerencia vê também rascunhos e arquivados (pré-visualização).
    if (article.status !== "PUBLISHED" && !canManage) notFound();
    if (!this.visible(codes, article)) notFound();

    const related = article.relatedTo
      .map((relation) => relation.related)
      .filter((row) => row.status === "PUBLISHED" && this.visible(codes, row));
    const exclude = new Set([article.id, ...related.map((row) => row.id)]);
    const recommended = (await this.publishedVisible(codes, { categoryId: article.categoryId }))
      .filter((row) => !exclude.has(row.id))
      .slice(0, 4);

    return {
      id: article.id,
      slug: article.slug,
      title: article.title,
      summary: article.summary,
      kind: article.kind,
      status: article.status,
      keywords: article.keywords,
      content: article.content as HelpBlock[],
      updatedAt: article.updatedAt.toISOString(),
      category: { slug: article.category.slug, title: article.category.title },
      related: related.map(presentSummary),
      recommended: recommended.map(presentSummary),
      canManage,
    };
  }

  async search(query: string, actor: Actor) {
    const terms = searchTerms(query);
    if (!terms.length) return { query, results: [] };
    const { codes } = await this.access(actor);
    const rows = await prisma.helpArticle.findMany({
      where: { status: "PUBLISHED" },
      select: { ...summarySelect, keywords: true, searchText: true },
    });
    const results = rows
      .filter((row) => this.visible(codes, row))
      .map((row) => ({ row, score: scoreArticle(row, terms) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.row.title.localeCompare(b.row.title, "pt-BR"))
      .slice(0, 15)
      .map((item) => presentSummary(item.row));
    return { query, results };
  }

  /** Ajuda contextual: artigos marcados para uma tela; o primeiro vem com o conteúdo. */
  async context(key: string, actor: Actor) {
    const { codes } = await this.access(actor);
    const rows = await this.publishedVisible(codes, { contextKeys: { has: key } });
    if (!rows.length) return { key, primary: null, others: [] };
    const primary = await this.article(rows[0]!.slug, actor);
    return { key, primary, others: rows.slice(1, 6).map(presentSummary) };
  }

  async openImage(id: string) {
    const image = await prisma.helpImage.findUnique({ where: { id } });
    if (!image) throw new ApiError("Imagem não encontrada.", 404, "HELP_IMAGE_NOT_FOUND");
    const file = await fileStorage.open(HELP_IMAGE_CONTEXT, image.storageKey);
    return { ...file, mimeType: image.mimeType, contentDisposition: buildContentDisposition("inline", image.fileName) };
  }

  // -------------------------------------------------------------------
  // Administração (HELP_MANAGE)
  // -------------------------------------------------------------------

  async listArticles(query: AdminListQuery) {
    const search = query.search ? normalizeSearch(query.search) : "";
    const rows = await prisma.helpArticle.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
        ...(search ? { OR: [{ searchText: { contains: search } }, { title: { contains: query.search, mode: "insensitive" } }] } : {}),
      },
      select: { ...summarySelect, updatedByName: true, publishedAt: true, contextKeys: true },
      orderBy: [{ category: { sortOrder: "asc" } }, { sortOrder: "asc" }, { title: "asc" }],
    });
    return rows.map((row) => ({
      ...presentSummary(row),
      categoryId: row.category.id,
      updatedByName: row.updatedByName,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      contextKeys: row.contextKeys,
    }));
  }

  async getArticle(id: string) {
    const article = await prisma.helpArticle.findUnique({
      where: { id },
      include: { relatedTo: { orderBy: { sortOrder: "asc" }, select: { relatedArticleId: true } } },
    });
    if (!article) notFound();
    return {
      id: article.id,
      categoryId: article.categoryId,
      slug: article.slug,
      title: article.title,
      summary: article.summary,
      kind: article.kind,
      status: article.status,
      keywords: article.keywords,
      contextKeys: article.contextKeys,
      content: article.content as HelpBlock[],
      requiredPermission: article.requiredPermission,
      sortOrder: article.sortOrder,
      relatedArticleIds: article.relatedTo.map((item) => item.relatedArticleId),
      publishedAt: article.publishedAt?.toISOString() ?? null,
      updatedAt: article.updatedAt.toISOString(),
      updatedByName: article.updatedByName,
    };
  }

  private async actorName(actor: Actor) {
    const user = await prisma.user.findUnique({ where: { id: actor.id }, select: { name: true, email: true } });
    return user?.name?.trim() || user?.email || "Usuário";
  }

  private async validateArticle(input: ArticleInput, currentId: string | null) {
    const category = await prisma.helpCategory.findUnique({ where: { id: input.categoryId }, select: { id: true } });
    if (!category) throw new ApiError("Categoria não encontrada.", 422, "HELP_CATEGORY_NOT_FOUND");
    const slug = input.slug || slugify(input.title);
    const taken = await prisma.helpArticle.findUnique({ where: { slug }, select: { id: true } });
    if (taken && taken.id !== currentId) throw new ApiError("Já existe um artigo com este endereço (slug).", 409, "HELP_SLUG_TAKEN");
    const content = helpContentSchema.parse(input.content);
    const imageIds = [...new Set(contentImageIds(content))];
    if (imageIds.length) {
      const found = await prisma.helpImage.count({ where: { id: { in: imageIds } } });
      if (found !== imageIds.length) throw new ApiError("Há imagem do conteúdo que não existe mais. Envie a imagem novamente.", 422, "HELP_IMAGE_NOT_FOUND");
    }
    const relatedIds = [...new Set(input.relatedArticleIds)].filter((id) => id !== currentId);
    if (relatedIds.length) {
      const found = await prisma.helpArticle.count({ where: { id: { in: relatedIds } } });
      if (found !== relatedIds.length) throw new ApiError("Artigo relacionado não encontrado.", 422, "HELP_RELATED_NOT_FOUND");
    }
    const keywords = [...new Set(input.keywords.map((item) => item.trim()).filter(Boolean))];
    const searchText = normalizeSearch([input.title, input.summary, keywords.join(" "), contentText(content)].join(" "));
    return { slug, content, relatedIds, keywords, searchText };
  }

  async createArticle(input: ArticleInput, actor: Actor) {
    const valid = await this.validateArticle(input, null);
    const created = await prisma.helpArticle.create({
      data: {
        categoryId: input.categoryId,
        slug: valid.slug,
        title: input.title,
        summary: input.summary,
        kind: input.kind,
        keywords: valid.keywords,
        contextKeys: input.contextKeys,
        content: valid.content as Prisma.InputJsonValue,
        searchText: valid.searchText,
        requiredPermission: input.requiredPermission,
        sortOrder: input.sortOrder,
        updatedById: actor.id,
        updatedByName: await this.actorName(actor),
        relatedTo: { create: valid.relatedIds.map((relatedArticleId, sortOrder) => ({ relatedArticleId, sortOrder })) },
      },
    });
    return this.getArticle(created.id);
  }

  async updateArticle(id: string, input: ArticleInput, actor: Actor) {
    await this.getArticle(id);
    const valid = await this.validateArticle(input, id);
    await prisma.$transaction(async (tx) => {
      await tx.helpArticleRelation.deleteMany({ where: { articleId: id } });
      await tx.helpArticle.update({
        where: { id },
        data: {
          categoryId: input.categoryId,
          slug: valid.slug,
          title: input.title,
          summary: input.summary,
          kind: input.kind,
          keywords: valid.keywords,
          contextKeys: input.contextKeys,
          content: valid.content as Prisma.InputJsonValue,
          searchText: valid.searchText,
          requiredPermission: input.requiredPermission,
          sortOrder: input.sortOrder,
          updatedById: actor.id,
          updatedByName: await this.actorName(actor),
          relatedTo: { create: valid.relatedIds.map((relatedArticleId, sortOrder) => ({ relatedArticleId, sortOrder })) },
        },
      });
    });
    return this.getArticle(id);
  }

  async changeStatus(id: string, action: "publish" | "unpublish" | "archive" | "restore", actor: Actor) {
    const article = await this.getArticle(id);
    const next = { publish: "PUBLISHED", unpublish: "DRAFT", archive: "ARCHIVED", restore: "DRAFT" }[action];
    const allowed: Record<typeof action, string[]> = {
      publish: ["DRAFT", "ARCHIVED"],
      unpublish: ["PUBLISHED"],
      archive: ["DRAFT", "PUBLISHED"],
      restore: ["ARCHIVED"],
    };
    if (!allowed[action].includes(article.status)) {
      throw new ApiError("Esta ação não se aplica ao status atual do artigo.", 409, "HELP_ARTICLE_STATUS_CONFLICT");
    }
    if (action === "publish" && !article.content.length) {
      throw new ApiError("Adicione conteúdo antes de publicar.", 422, "HELP_ARTICLE_EMPTY");
    }
    await prisma.helpArticle.update({
      where: { id },
      data: {
        status: next,
        ...(action === "publish" ? { publishedAt: new Date() } : {}),
        updatedById: actor.id,
        updatedByName: await this.actorName(actor),
      },
    });
    return this.getArticle(id);
  }

  /** Exclusão definitiva só de rascunho nunca publicado; publicado já visto é arquivado. */
  async deleteArticle(id: string) {
    const article = await this.getArticle(id);
    if (article.status !== "DRAFT" || article.publishedAt) {
      throw new ApiError("Só rascunhos nunca publicados podem ser excluídos. Use Arquivar.", 409, "HELP_ARTICLE_DELETE_CONFLICT");
    }
    await prisma.helpArticle.delete({ where: { id } });
  }

  async listCategories() {
    const [categories, counts] = await Promise.all([
      prisma.helpCategory.findMany({ orderBy: [{ sortOrder: "asc" }, { title: "asc" }] }),
      prisma.helpArticle.groupBy({ by: ["categoryId", "status"], _count: { _all: true } }),
    ]);
    return categories.map((category) => {
      const rows = counts.filter((row) => row.categoryId === category.id);
      const count = (status: string) => rows.filter((row) => row.status === status).reduce((sum, row) => sum + row._count._all, 0);
      return {
        id: category.id,
        slug: category.slug,
        title: category.title,
        description: category.description,
        icon: category.icon,
        sortOrder: category.sortOrder,
        requiredPermission: category.requiredPermission,
        isActive: category.isActive,
        published: count("PUBLISHED"),
        drafts: count("DRAFT"),
        archived: count("ARCHIVED"),
      };
    });
  }

  async createCategory(input: CategoryInput) {
    const slug = input.slug || slugify(input.title);
    if (await prisma.helpCategory.findUnique({ where: { slug }, select: { id: true } })) {
      throw new ApiError("Já existe uma categoria com este endereço (slug).", 409, "HELP_CATEGORY_SLUG_TAKEN");
    }
    const last = await prisma.helpCategory.aggregate({ _max: { sortOrder: true } });
    await prisma.helpCategory.create({ data: { ...input, slug, sortOrder: (last._max.sortOrder ?? 0) + 10 } });
    return this.listCategories();
  }

  async updateCategory(id: string, input: CategoryInput) {
    const current = await prisma.helpCategory.findUnique({ where: { id } });
    if (!current) throw new ApiError("Categoria não encontrada.", 404, "HELP_CATEGORY_NOT_FOUND");
    const slug = input.slug || current.slug;
    const taken = await prisma.helpCategory.findUnique({ where: { slug }, select: { id: true } });
    if (taken && taken.id !== id) throw new ApiError("Já existe uma categoria com este endereço (slug).", 409, "HELP_CATEGORY_SLUG_TAKEN");
    await prisma.helpCategory.update({ where: { id }, data: { ...input, slug } });
    return this.listCategories();
  }

  async reorderCategories(ids: string[]) {
    const existing = await prisma.helpCategory.findMany({ select: { id: true } });
    if (existing.length !== ids.length || !existing.every((item) => ids.includes(item.id))) {
      throw new ApiError("Envie todas as categorias na nova ordem.", 422, "HELP_CATEGORY_REORDER_INVALID");
    }
    await prisma.$transaction(ids.map((id, index) => prisma.helpCategory.update({ where: { id }, data: { sortOrder: (index + 1) * 10 } })));
    return this.listCategories();
  }

  async deleteCategory(id: string) {
    const articles = await prisma.helpArticle.count({ where: { categoryId: id } });
    if (articles) throw new ApiError("A categoria tem artigos. Mova-os ou desative a categoria.", 409, "HELP_CATEGORY_NOT_EMPTY");
    await prisma.helpCategory.delete({ where: { id } }).catch(() => {
      throw new ApiError("Categoria não encontrada.", 404, "HELP_CATEGORY_NOT_FOUND");
    });
    return this.listCategories();
  }

  async uploadImage(file: IncomingStoredFile, alt: string | undefined, actor: Actor, seedKey?: string) {
    const inspection = inspectFile(file.buffer, file.originalName);
    if (!inspection.ok) throw new ApiError(inspection.message, 422, inspection.code);
    if (!IMAGE_MIME_TYPES.has(inspection.file.mimeType)) {
      throw new ApiError("Envie imagens em PNG ou JPEG.", 422, "HELP_IMAGE_TYPE");
    }
    const stored = await fileStorage.save(HELP_IMAGE_CONTEXT, file);
    const image = await prisma.helpImage.create({
      data: {
        storageKey: stored.storageKey,
        fileName: stored.fileName,
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        alt: alt || null,
        seedKey: seedKey ?? null,
        createdById: actor.id,
      },
    });
    return { id: image.id, alt: image.alt, fileName: image.fileName };
  }
}
