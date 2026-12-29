import { z } from "zod";

const name = z.string().trim().min(2, "Informe o nome da função (mínimo de 2 caracteres).").max(100);
const description = z.string().trim().max(500).nullable().optional();

export const createProfessionalFunctionSchema = z
  .object({ name, description })
  .strict();

export const updateProfessionalFunctionSchema = z
  .object({
    name: name.optional(),
    description,
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, { message: "Informe pelo menos um campo para atualização." });

export const listProfessionalFunctionsSchema = z
  .object({
    status: z.enum(["ACTIVE", "INACTIVE", "ALL"]).default("ALL"),
    search: z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? undefined : value), z.string().trim().max(100).optional()),
  })
  .strict();

export type CreateProfessionalFunctionInput = z.infer<typeof createProfessionalFunctionSchema>;
export type UpdateProfessionalFunctionInput = z.infer<typeof updateProfessionalFunctionSchema>;
export type ListProfessionalFunctionsQuery = z.infer<typeof listProfessionalFunctionsSchema>;
