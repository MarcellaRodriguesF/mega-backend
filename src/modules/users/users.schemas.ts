import { z } from "zod";

// .strict(): campos administrativos ou desconhecidos no payload (ex.: passwordHash,
// lastLoginAt, id) são recusados com 422 em vez de silenciosamente ignorados.

export const createUserSchema = z
  .object({
    name: z.string().trim().min(1).max(150).optional(),

    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Informe um e-mail válido.")
      .max(255),

    password: z
      .string()
      .min(8, "A senha deve ter pelo menos 8 caracteres.")
      .max(100),

    accessProfileId: z.uuid("Perfil de acesso inválido."),

    // Função profissional: independente do perfil, não concede permissões.
    professionalFunctionId: z.uuid("Função profissional inválida.").nullable().optional(),
  })
  .strict();

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(1).max(150).optional(),

    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Informe um e-mail válido.")
      .max(255)
      .optional(),

    password: z
      .string()
      .min(8, "A senha deve ter pelo menos 8 caracteres.")
      .max(100)
      .optional(),

    accessProfileId: z.uuid("Perfil de acesso inválido.").optional(),

    status: z.enum(["ACTIVE", "INACTIVE"]).optional(),

    professionalFunctionId: z.uuid("Função profissional inválida.").nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Informe pelo menos um campo para atualização.",
  });

export type CreateUserInput = z.infer<typeof createUserSchema>;

export type UpdateUserInput = z.infer<typeof updateUserSchema>;
