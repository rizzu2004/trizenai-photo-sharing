import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  actionError,
  ConflictError,
  errorResponse,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  toErrorBody,
  UnauthorizedError,
  validationErrorFromZod,
} from "@/server/errors";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("toErrorBody", () => {
  it.each([
    [new UnauthorizedError(), 401, "UNAUTHORIZED"],
    [new ForbiddenError(), 403, "FORBIDDEN"],
    [new NotFoundError(), 404, "NOT_FOUND"],
    [new ConflictError("Already exists."), 409, "CONFLICT"],
    [new RateLimitedError(60), 429, "RATE_LIMITED"],
  ])("maps %s to its status and code", (error, status, code) => {
    const result = toErrorBody(error);
    expect(result.status).toBe(status);
    expect(result.body.error.code).toBe(code);
    expect(result.body.error.message).toBe(error.message);
  });

  it("hides the details of unexpected errors", () => {
    const result = toErrorBody(
      new Error("connection string postgres://secret@host"),
    );
    expect(result.status).toBe(500);
    expect(result.body.error.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(result.body)).not.toContain("secret");
  });
});

describe("validationErrorFromZod", () => {
  it("groups messages by field path", () => {
    const schema = z.object({
      name: z.string().min(2, "too short"),
      age: z.number(),
    });
    const parsed = schema.safeParse({ name: "a", age: "x" });
    const error = validationErrorFromZod(parsed.error!);
    expect(error.status).toBe(400);
    expect(error.fieldErrors?.name).toEqual(["too short"]);
    expect(error.fieldErrors?.age).toHaveLength(1);
  });
});

describe("errorResponse", () => {
  it("returns a JSON envelope with Retry-After for rate limits", async () => {
    const response = errorResponse(new RateLimitedError(120), "test");
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("120");
    expect(await response.json()).toEqual({
      error: { code: "RATE_LIMITED", message: expect.any(String) },
    });
  });

  it("logs unexpected errors server-side but returns a generic message", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = errorResponse(
      new Error("boom: internal detail"),
      "test-context",
    );
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain(
      "internal detail",
    );
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0]?.[0]).toContain("test-context");
  });

  it("does not log expected errors", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    errorResponse(new NotFoundError(), "test");
    expect(log).not.toHaveBeenCalled();
  });
});

describe("actionError", () => {
  it("wraps errors in a failed ActionResult", () => {
    expect(actionError(new ForbiddenError("Nope."), "test")).toEqual({
      ok: false,
      error: { code: "FORBIDDEN", message: "Nope." },
    });
  });
});
