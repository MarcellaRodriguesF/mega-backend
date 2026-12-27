import type { Request, Response } from "express";

import { forgotPasswordSchema, loginSchema, resetPasswordSchema, verifyResetTokenSchema } from "./auth.schemas.js";
import { PasswordResetService } from "./password-reset.service.js";
import { AuthService, type IssuedTokens } from "./auth.service.js";
import { successResponse } from "../../shared/http/api-response.js";
import { ApiError } from "../../shared/http/api-error.js";
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  accessCookieOptions,
  clearAccessCookieOptions,
  clearRefreshCookieOptions,
  readCookie,
  refreshCookieOptions,
} from "../../shared/security/cookies.js";

function clientMeta(req: Request) {
  const userAgent = req.get("user-agent");
  return { ip: req.ip ?? null, userAgent: userAgent ?? null };
}

function setSessionCookies(res: Response, tokens: Pick<IssuedTokens, "accessToken" | "refreshToken" | "persistent">) {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, accessCookieOptions(tokens.persistent));
  if (tokens.refreshToken) {
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, refreshCookieOptions(tokens.persistent));
  }
}

function clearSessionCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, clearAccessCookieOptions());
  res.clearCookie(REFRESH_COOKIE, clearRefreshCookieOptions());
}

export class AuthController {
  private readonly authService = new AuthService();
  private readonly passwordReset = new PasswordResetService();

  /** Resposta idêntica para qualquer e-mail (não revela se a conta existe). */
  async forgotPassword(req: Request, res: Response) {
    const { email } = forgotPasswordSchema.parse(req.body);
    await this.passwordReset.request(email, clientMeta(req));
    res.setHeader("Cache-Control", "no-store");
    return successResponse(
      res,
      null,
      "Se existir uma conta com este e-mail, enviaremos as instruções para criar uma nova senha.",
      202,
    );
  }

  async verifyResetToken(req: Request, res: Response) {
    const { token } = verifyResetTokenSchema.parse(req.body);
    const result = await this.passwordReset.verify(token, clientMeta(req));
    res.setHeader("Cache-Control", "no-store");
    return successResponse(res, result, "Link de redefinição válido.");
  }

  async resetPassword(req: Request, res: Response) {
    const { token, password } = resetPasswordSchema.parse(req.body);
    await this.passwordReset.reset(token, password, clientMeta(req));
    // A redefinição encerra as sessões: limpa também os cookies deste navegador.
    clearSessionCookies(res);
    res.setHeader("Cache-Control", "no-store");
    return successResponse(res, null, "Senha redefinida com sucesso. Entre com a nova senha.");
  }

  async login(req: Request, res: Response) {
    const input = loginSchema.parse(req.body);
    const result = await this.authService.login(input, clientMeta(req));

    setSessionCookies(res, result);
    // Tokens só em cookies httpOnly: nunca no corpo da resposta.
    res.setHeader("Cache-Control", "no-store");

    return successResponse(
      res,
      { user: result.user },
      "Login realizado com sucesso.",
    );
  }

  async refresh(req: Request, res: Response) {
    try {
      const tokens = await this.authService.refresh(readCookie(req, REFRESH_COOKIE));
      setSessionCookies(res, tokens);
      res.setHeader("Cache-Control", "no-store");
      return successResponse(res, null, "Sessão renovada com sucesso.");
    } catch (error) {
      // Renovação recusada: o navegador não deve manter cookies inúteis.
      if (error instanceof ApiError && (error.statusCode === 401 || error.statusCode === 403)) {
        clearSessionCookies(res);
      }
      throw error;
    }
  }

  async me(req: Request, res: Response) {
    if (!req.user) {
      throw new ApiError("Usuário não autenticado.", 401, "AUTH_TOKEN_MISSING");
    }

    const user = await this.authService.me(req.user.id);

    return successResponse(res, { user }, "Sessão consultada com sucesso.");
  }

  async logout(req: Request, res: Response) {
    try {
      await this.authService.logout({
        refreshToken: readCookie(req, REFRESH_COOKIE),
        accessToken: readCookie(req, ACCESS_COOKIE),
      });
    } finally {
      clearSessionCookies(res);
    }

    return successResponse(res, null, "Logout realizado com sucesso.");
  }
}
