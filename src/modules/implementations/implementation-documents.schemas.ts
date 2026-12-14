import { z } from "zod";

export const implementationDocumentCategorySchema = z.enum([
  "PROPOSAL",
  "CONTRACT",
  "REFERENCE_SCHEDULE",
  "OTHER",
]);

export const implementationDocumentFieldsSchema = z.object({
  category: implementationDocumentCategorySchema,
  name: z.string().trim().min(1).max(150).optional(),
});

export const updateImplementationDocumentSchema = z.object({
  category: implementationDocumentCategorySchema.optional(),
  name: z.string().trim().min(1).max(150).optional(),
}).refine((fields) => Object.keys(fields).length > 0);

export const implementationEventsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export type ImplementationDocumentCategoryInput = z.infer<typeof implementationDocumentCategorySchema>;
export type ImplementationDocumentFields = z.infer<typeof implementationDocumentFieldsSchema>;
export type UpdateImplementationDocumentFields = z.infer<typeof updateImplementationDocumentSchema>;
