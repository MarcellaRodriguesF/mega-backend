import type { Request, Response, NextFunction } from "express";

import { AuthorizationRepository } from "../modules/authorization/authorization.repository.js";
import { ApiError } from "../shared/http/api-error.js";
import {
  PERMISSIONS,
  PermissionCode,
} from "../modules/authorization/authorization.permissions.js";

const authorizationRepository = new AuthorizationRepository();

export function authorizePermission(permissionCode: PermissionCode) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        throw new ApiError(
          "Usuário não autenticado.",
          401,
          "AUTH_TOKEN_MISSING",
        );
      }

      const hasPermission = await authorizationRepository.hasPermission(
        req.user.accessProfileId,
        permissionCode,
      );

      if (!hasPermission) {
        throw new ApiError(
          "Você não possui permissão para realizar esta operação.",
          403,
          "FORBIDDEN",
        );
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export function authorizeAnyPermission(permissionCodes: PermissionCode[]) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (!req.user)
        throw new ApiError(
          "Usuário não autenticado.",
          401,
          "AUTH_TOKEN_MISSING",
        );
      const grants = await Promise.all(
        permissionCodes.map((code) =>
          authorizationRepository.hasPermission(
            req.user!.accessProfileId,
            code,
          ),
        ),
      );
      if (!grants.some(Boolean))
        throw new ApiError(
          "Você não possui permissão para realizar esta operação.",
          403,
          "FORBIDDEN",
        );
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export function authorizeTicketCreateStatus() {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        throw new ApiError(
          "Usuário não autenticado.",
          401,
          "AUTH_TOKEN_MISSING",
        );
      }

      // authMiddleware resolves this profile from the active database user;
      // the accessProfileId claim in the JWT is deliberately not consulted here.
      const requiredPermission =
        req.body?.status === "IN_PROGRESS"
          ? PERMISSIONS.TICKETS_CHANGE_STATUS
          : req.body?.status === "CLOSED"
            ? PERMISSIONS.TICKETS_CLOSE
            : null;

      if (
        requiredPermission &&
        !(await authorizationRepository.hasPermission(
          req.user.accessProfileId,
          requiredPermission,
        ))
      ) {
        throw new ApiError(
          "Você não possui permissão para realizar esta operação.",
          403,
          "FORBIDDEN",
        );
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export function authorizeTicketCloseDate() {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        throw new ApiError(
          "Usuário não autenticado.",
          401,
          "AUTH_TOKEN_MISSING",
        );
      }
      if (
        req.body?.closedAt !== undefined &&
        !(await authorizationRepository.hasPermission(
          req.user.accessProfileId,
          PERMISSIONS.TICKETS_CLOSE,
        ))
      ) {
        throw new ApiError(
          "Você não possui permissão para alterar a data de conclusão.",
          403,
          "FORBIDDEN",
        );
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}
