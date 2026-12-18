export interface ApiErrorDetails {
  field?: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly code: string,
    public readonly details?: ApiErrorDetails[],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** 429 com o cabeçalho Retry-After (em segundos) aplicado pelo middleware de erro. */
export class RateLimitError extends ApiError {
  constructor(
    message: string,
    code: string,
    public readonly retryAfterSeconds: number,
  ) {
    super(message, 429, code);
    this.name = "RateLimitError";
  }
}
