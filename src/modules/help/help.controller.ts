import type { Request, Response } from "express";
import { z } from "zod";

import { ApiError } from "../../shared/http/api-error.js";
import { successResponse } from "../../shared/http/api-response.js";
import { streamStoredFile } from "../../shared/storage/stream-stored-file.js";
import { HelpService } from "./help.service.js";
import {
  adminListQuerySchema,
  articleInputSchema,
  categoryInputSchema,
  imageFieldsSchema,
  reorderSchema,
  searchQuerySchema,
} from "./help.schemas.js";

function actor(req: Request) {
  if (!req.user) throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
  return req.user;
}

const uuid = z.uuid();
const slug = z.string().trim().toLowerCase().max(120).regex(/^[a-z0-9-]+$/);

function id(req: Request) {
  const parsed = uuid.safeParse(req.params.id);
  if (!parsed.success) throw new ApiError("Identificador inválido.", 422, "VALIDATION_ERROR");
  return parsed.data;
}

function slugParam(req: Request, name = "slug") {
  const parsed = slug.safeParse(req.params[name]);
  if (!parsed.success) throw new ApiError("Endereço inválido.", 404, "HELP_ARTICLE_NOT_FOUND");
  return parsed.data;
}

export class HelpController {
  private readonly service = new HelpService();

  home = async (req: Request, res: Response) => successResponse(res, await this.service.home(actor(req)), "Central de Ajuda carregada.");
  search = async (req: Request, res: Response) =>
    successResponse(res, await this.service.search(searchQuerySchema.parse(req.query).q, actor(req)), "Busca concluída.");
  category = async (req: Request, res: Response) => successResponse(res, await this.service.category(slugParam(req), actor(req)), "Categoria carregada.");
  article = async (req: Request, res: Response) => successResponse(res, await this.service.article(slugParam(req), actor(req)), "Artigo carregado.");
  context = async (req: Request, res: Response) => successResponse(res, await this.service.context(slugParam(req, "key"), actor(req)), "Ajuda contextual carregada.");
  image = async (req: Request, res: Response) => streamStoredFile(res, await this.service.openImage(id(req)));

  listArticles = async (req: Request, res: Response) =>
    successResponse(res, await this.service.listArticles(adminListQuerySchema.parse(req.query)), "Artigos listados.");
  getArticle = async (req: Request, res: Response) => successResponse(res, await this.service.getArticle(id(req)), "Artigo carregado.");
  createArticle = async (req: Request, res: Response) =>
    successResponse(res, await this.service.createArticle(articleInputSchema.parse(req.body), actor(req)), "Artigo criado.", 201);
  updateArticle = async (req: Request, res: Response) =>
    successResponse(res, await this.service.updateArticle(id(req), articleInputSchema.parse(req.body), actor(req)), "Artigo salvo.");
  changeStatus = (action: "publish" | "unpublish" | "archive" | "restore") => async (req: Request, res: Response) =>
    successResponse(res, await this.service.changeStatus(id(req), action, actor(req)), "Status do artigo atualizado.");
  deleteArticle = async (req: Request, res: Response) => {
    await this.service.deleteArticle(id(req));
    return successResponse(res, null, "Artigo excluído.");
  };

  listCategories = async (_req: Request, res: Response) => successResponse(res, await this.service.listCategories(), "Categorias listadas.");
  createCategory = async (req: Request, res: Response) =>
    successResponse(res, await this.service.createCategory(categoryInputSchema.parse(req.body)), "Categoria criada.", 201);
  updateCategory = async (req: Request, res: Response) =>
    successResponse(res, await this.service.updateCategory(id(req), categoryInputSchema.parse(req.body)), "Categoria salva.");
  reorderCategories = async (req: Request, res: Response) =>
    successResponse(res, await this.service.reorderCategories(reorderSchema.parse(req.body).ids), "Categorias reordenadas.");
  deleteCategory = async (req: Request, res: Response) => successResponse(res, await this.service.deleteCategory(id(req)), "Categoria excluída.");

  uploadImage = async (req: Request, res: Response) => {
    const file = req.file;
    if (!file) throw new ApiError("Selecione uma imagem.", 422, "HELP_IMAGE_REQUIRED");
    const fields = imageFieldsSchema.parse(req.body ?? {});
    const image = await this.service.uploadImage({ buffer: file.buffer, originalName: file.originalname }, fields.alt, actor(req));
    return successResponse(res, image, "Imagem enviada.", 201);
  };
}
