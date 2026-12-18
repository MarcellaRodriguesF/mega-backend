import "express";

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        accessProfileId: string;
        /** Sessão autenticada (auth_sessions). */
        sessionId?: string;
      };
    }
  }
}
