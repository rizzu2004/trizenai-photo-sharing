import type { z } from "zod";

export type ErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

export type FieldErrors = Record<string, string[]>;

/**
 * An expected failure whose message is safe to show to the client.
 * Anything that is not an AppError is treated as an unexpected 500 and its
 * details are logged server-side only.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fieldErrors?: FieldErrors;

  constructor(
    code: ErrorCode,
    status: number,
    message: string,
    options?: { fieldErrors?: FieldErrors; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.fieldErrors = options?.fieldErrors;
  }
}

export class ValidationError extends AppError {
  constructor(message = "Invalid input.", fieldErrors?: FieldErrors) {
    super("VALIDATION_ERROR", 400, message, { fieldErrors });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "You need to sign in to continue.") {
    super("UNAUTHORIZED", 401, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to perform this action.") {
    super("FORBIDDEN", 403, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Not found.") {
    super("NOT_FOUND", 404, message);
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super("CONFLICT", 409, message);
  }
}

export class RateLimitedError extends AppError {
  readonly retryAfterSeconds: number;

  constructor(
    retryAfterSeconds: number,
    message = "Too many attempts. Please try again later.",
  ) {
    super("RATE_LIMITED", 429, message);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Converts a Zod failure into a ValidationError with per-field messages. */
export function validationErrorFromZod(error: z.ZodError): ValidationError {
  const fieldErrors: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_root";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return new ValidationError("Invalid input.", fieldErrors);
}

export type ErrorBody = {
  error: { code: ErrorCode; message: string; fieldErrors?: FieldErrors };
};

const INTERNAL_ERROR_MESSAGE = "Something went wrong. Please try again.";

/** Maps any thrown value to an HTTP status and a client-safe JSON body. */
export function toErrorBody(error: unknown): {
  status: number;
  body: ErrorBody;
} {
  if (error instanceof AppError) {
    return {
      status: error.status,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
        },
      },
    };
  }
  return {
    status: 500,
    body: {
      error: { code: "INTERNAL_ERROR", message: INTERNAL_ERROR_MESSAGE },
    },
  };
}

/** Structured server-side log line for unexpected errors (never sent to clients). */
export function logUnexpectedError(error: unknown, context: string): void {
  const details =
    error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack }
      : { value: String(error) };
  console.error(JSON.stringify({ level: "error", context, ...details }));
}

/** Builds a JSON error response for Route Handlers. */
export function errorResponse(error: unknown, context: string): Response {
  const { status, body } = toErrorBody(error);
  if (status >= 500) logUnexpectedError(error, context);

  const headers = new Headers();
  if (error instanceof RateLimitedError) {
    headers.set("Retry-After", String(error.retryAfterSeconds));
  }
  return Response.json(body, { status, headers });
}

/** Result type returned by Server Actions, which cannot throw to the client safely. */
export type ActionResult<T = undefined> =
  { ok: true; data: T } | { ok: false; error: ErrorBody["error"] };

export function actionError(
  error: unknown,
  context: string,
): ActionResult<never> {
  const { status, body } = toErrorBody(error);
  if (status >= 500) logUnexpectedError(error, context);
  return { ok: false, error: body.error };
}
