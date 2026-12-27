import { z } from "zod";

import { PERMISSIONS } from "../authorization/authorization.permissions.js";
import { helpContentSchema } from "./help.content.js";
import { HELP_ARTICLE_KINDS, HELP_ARTICLE_STATUSES } from "./help.rules.js";

const PERMISSION_CODES = Object.values(PERMISSIONS) as [string, ...string[]];
const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use letras minúsculas, números e hífens.").max(110);
const permission = z.enum(PERMISSION_CODES).nullish().transform((value) => value ?? null);
const key = z.string().trim().toLowerCase().regex(/^[a-z0-9-]+$/).max(60);

export const searchQuerySchema = z.object({ q: z.string().trim().max(200).default("") }).strict();

export const articleInputSchema = z
  .object({
    categoryId: z.uuid(),
    title: z.string().trim().min(3, "Informe o título.").max(200),
    slug: slug.optional(),
    summary: z.string().trim().min(3, "Informe a descrição resumida.").max(400),
    kind: z.enum(HELP_ARTICLE_KINDS).default("TUTORIAL"),
    keywords: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
    contextKeys: z.array(key).max(10).default([]),
    content: helpContentSchema.default([]),
    requiredPermission: permission,
    sortOrder: z.number().int().min(0).max(10_000).default(0),
    relatedArticleIds: z.array(z.uuid()).max(12).default([]),
  })
  .strict();

export const adminListQuerySchema = z
  .object({
    status: z.enum(HELP_ARTICLE_STATUSES).optional(),
    categoryId: z.uuid().optional(),
    search: z.string().trim().max(120).optional(),
  })
  .strict();

export const categoryInputSchema = z
  .object({
    title: z.string().trim().min(2, "Informe o nome da categoria.").max(120),
    slug: slug.optional(),
    description: z.string().trim().max(300).nullish().transform((value) => value || null),
    icon: z.string().trim().max(40).default("book"),
    requiredPermission: permission,
    isActive: z.boolean().default(true),
  })
  .strict();

export const reorderSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) }).strict();

export const imageFieldsSchema = z.object({ alt: z.string().trim().max(255).optional() });

export type ArticleInput = z.infer<typeof articleInputSchema>;
export type CategoryInput = z.infer<typeof categoryInputSchema>;
export type AdminListQuery = z.infer<typeof adminListQuerySchema>;
