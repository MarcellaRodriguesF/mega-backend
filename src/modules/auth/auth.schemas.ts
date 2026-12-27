import { z } from "zod";

export const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
  /** "Manter conectado" (padrão: sim, o comportamento anterior). */
  remember: z.boolean().default(true),
});

/** Mesma política de senha do cadastro de usuários (8 a 100 caracteres). */
export const passwordPolicy = z.string().min(8, "A senha deve ter pelo menos 8 caracteres.").max(100, "A senha deve ter no máximo 100 caracteres.");

export const forgotPasswordSchema = z.object({ email: z.string().trim().email("Informe um e-mail válido.").max(255) }).strict();

const resetToken = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/, "Link de redefinição inválido.");

export const verifyResetTokenSchema = z.object({ token: resetToken }).strict();

export const resetPasswordSchema = z
  .object({ token: resetToken, password: passwordPolicy, passwordConfirmation: z.string() })
  .strict()
  .refine((data) => data.password === data.passwordConfirmation, { message: "As senhas não conferem.", path: ["passwordConfirmation"] });

export type LoginInput = z.infer<typeof loginSchema>;
