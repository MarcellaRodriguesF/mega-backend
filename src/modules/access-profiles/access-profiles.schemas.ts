import { z } from "zod";

// Códigos de permissão: formato do catálogo (MAIÚSCULAS_COM_SUBLINHADO). A
// existência de cada código é conferida no banco pelo service.
const permissionCode = z
  .string()
  .trim()
  .regex(/^[A-Z][A-Z0-9_]{1,99}$/, "Código de permissão inválido.");

// .strict(): campos inesperados no payload são recusados, não ignorados.
export const createAccessProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "O nome deve ter pelo menos 2 caracteres.")
      .max(255),

    description: z.string().trim().max(255).nullable().optional(),

    permissionCodes: z.array(permissionCode).max(200).default([]),
  })
  .strict();

export const updateAccessProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Informe um nome válido.")
      .max(255)
      .optional(),
    description: z.string().trim().max(255).nullable().optional(),
    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
    permissionCodes: z.array(permissionCode).max(200).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Informe ao menos um campo para atualização.",
  });
