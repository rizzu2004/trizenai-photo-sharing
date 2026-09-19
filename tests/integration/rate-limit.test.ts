import { describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { RateLimitedError } from "@/server/errors";
import {
  clearRateLimit,
  consumeRateLimit,
  enforceRateLimit,
  refundRateLimit,
} from "@/server/rate-limit";

const rule = { max: 3, windowSeconds: 60 };
const at = (seconds: number) => new Date(Date.UTC(2026, 8, 15, 12, 0, seconds));

describe("consumeRateLimit", () => {
  it("counts hits within a window and refuses the one over the limit", async () => {
    const hits = [];
    for (let i = 0; i < 4; i++)
      hits.push(await consumeRateLimit("k", rule, at(i)));

    expect(hits.map((hit) => hit.count)).toEqual([1, 2, 3, 4]);
    expect(hits.map((hit) => hit.allowed)).toEqual([true, true, true, false]);
    // The window started at the first hit and does not slide.
    expect(hits[3]!.resetAt).toEqual(at(60));
    expect(hits[3]!.retryAfterSeconds).toBe(57);
  });

  it("starts a new window once the old one is over", async () => {
    for (let i = 0; i < 5; i++) await consumeRateLimit("k", rule, at(0));
    const next = await consumeRateLimit("k", rule, at(60));

    expect(next).toMatchObject({ count: 1, allowed: true, resetAt: at(120) });
  });

  it("keeps separate keys separate", async () => {
    for (let i = 0; i < 5; i++) await consumeRateLimit("a", rule, at(0));
    expect((await consumeRateLimit("b", rule, at(0))).count).toBe(1);
  });

  it("gives every concurrent hit its own count, so none slip under the limit", async () => {
    const hits = await Promise.all(
      Array.from({ length: 20 }, () => consumeRateLimit("burst", rule, at(0))),
    );

    expect(hits.map((hit) => hit.count).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    expect(hits.filter((hit) => hit.allowed)).toHaveLength(rule.max);
  });

  it("restarts an expired window exactly once under concurrency", async () => {
    await consumeRateLimit("boundary", rule, at(0));
    const hits = await Promise.all(
      Array.from({ length: 10 }, () =>
        consumeRateLimit("boundary", rule, at(90)),
      ),
    );

    expect(hits.map((hit) => hit.count).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 10 }, (_, i) => i + 1),
    );
    expect(new Set(hits.map((hit) => hit.resetAt.getTime()))).toEqual(
      new Set([at(150).getTime()]),
    );
  });

  it("prunes expired counters when a new one is created", async () => {
    await consumeRateLimit("old", rule, at(0));
    await consumeRateLimit("new", rule, at(3600));

    expect(
      await db.accessRateLimit.findUnique({ where: { key: "old" } }),
    ).toBeNull();
    expect(
      await db.accessRateLimit.findUnique({ where: { key: "new" } }),
    ).not.toBeNull();
  });
});

describe("enforceRateLimit", () => {
  it("throws a 429 error with Retry-After once over the limit", async () => {
    for (let i = 0; i < rule.max; i++) await enforceRateLimit("e", rule);

    const error = await enforceRateLimit("e", rule, "Slow down.").catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RateLimitedError);
    expect(error).toMatchObject({ status: 429, message: "Slow down." });
    expect((error as RateLimitedError).retryAfterSeconds).toBeGreaterThan(0);
  });
});

describe("refundRateLimit and clearRateLimit", () => {
  it("gives back one hit within the same window, never below zero", async () => {
    const first = await consumeRateLimit("r", rule, at(0));
    const second = await consumeRateLimit("r", rule, at(1));
    await refundRateLimit("r", second);
    await refundRateLimit("r", first);
    await refundRateLimit("r", first);

    expect(
      (await db.accessRateLimit.findUniqueOrThrow({ where: { key: "r" } }))
        .count,
    ).toBe(0);
  });

  it("does not refund into a later window", async () => {
    const old = await consumeRateLimit("w", rule, at(0));
    await consumeRateLimit("w", rule, at(61));
    await refundRateLimit("w", old);

    expect(
      (await db.accessRateLimit.findUniqueOrThrow({ where: { key: "w" } }))
        .count,
    ).toBe(1);
  });

  it("clears a counter entirely", async () => {
    for (let i = 0; i < 5; i++) await consumeRateLimit("c", rule, at(0));
    await clearRateLimit("c");
    expect((await consumeRateLimit("c", rule, at(1))).count).toBe(1);
  });
});
