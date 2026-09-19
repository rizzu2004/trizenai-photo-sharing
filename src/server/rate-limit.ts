import "server-only";
import { db } from "@/server/db";
import { logUnexpectedError, RateLimitedError } from "@/server/errors";
import { isUniqueConstraintError } from "@/server/prisma-errors";

/** At most `max` hits per fixed window of `windowSeconds`. */
export type RateLimitRule = { max: number; windowSeconds: number };

export type RateLimitHit = {
  /** Hits in the current window, including this one. */
  count: number;
  resetAt: Date;
  allowed: boolean;
  retryAfterSeconds: number;
};

const MAX_ATTEMPTS = 3;

function toHit(
  row: { count: number; resetAt: Date },
  rule: RateLimitRule,
  now: Date,
): RateLimitHit {
  return {
    count: row.count,
    resetAt: row.resetAt,
    allowed: row.count <= rule.max,
    retryAfterSeconds: Math.max(
      1,
      Math.ceil((row.resetAt.getTime() - now.getTime()) / 1000),
    ),
  };
}

/**
 * Records one hit against `key` and reports whether it is within `rule`.
 *
 * Counters live in Postgres, so limits hold across serverless instances.
 * Every write is a single conditional statement, so concurrent hits each
 * see their own count and can never all slip under the limit together:
 * 1. inside the current window: `count = count + 1`;
 * 2. window over: restart it at 1, unless another request just did;
 * 3. no counter yet: create it (a concurrent create sends us round again).
 */
export async function consumeRateLimit(
  key: string,
  rule: RateLimitRule,
  now = new Date(),
): Promise<RateLimitHit> {
  const select = { count: true, resetAt: true } as const;
  const resetAt = new Date(now.getTime() + rule.windowSeconds * 1000);

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const [current] = await db.accessRateLimit.updateManyAndReturn({
      where: { key, resetAt: { gt: now } },
      data: { count: { increment: 1 } },
      select,
    });
    if (current) return toHit(current, rule, now);

    const [restarted] = await db.accessRateLimit.updateManyAndReturn({
      where: { key, resetAt: { lte: now } },
      data: { count: 1, resetAt },
      select,
    });
    if (restarted) return toHit(restarted, rule, now);

    try {
      const created = await db.accessRateLimit.create({
        data: { key, count: 1, resetAt },
        select,
      });
      await pruneExpiredCounters(now);
      return toHit(created, rule, now);
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
    }
  }
  throw new Error("Could not record a rate limit hit.");
}

/** Records a hit and throws a 429 error when it goes over the limit. */
export async function enforceRateLimit(
  key: string,
  rule: RateLimitRule,
  message?: string,
): Promise<RateLimitHit> {
  const hit = await consumeRateLimit(key, rule);
  if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds, message);
  return hit;
}

/**
 * Gives back one hit (e.g. an attempt that turned out to be legitimate),
 * but only within the window it was taken from and never below zero.
 */
export async function refundRateLimit(key: string, hit: RateLimitHit) {
  await db.accessRateLimit.updateMany({
    where: { key, resetAt: hit.resetAt, count: { gt: 0 } },
    data: { count: { decrement: 1 } },
  });
}

/** Forgets a counter entirely (e.g. after a successful sign-in). */
export async function clearRateLimit(key: string) {
  await db.accessRateLimit.deleteMany({ where: { key } });
}

/**
 * Expired counters behave exactly like missing ones, so they can always be
 * removed. Runs whenever a new counter is created, which keeps the table
 * small without a scheduled job. A failure here never fails the request.
 */
async function pruneExpiredCounters(now: Date) {
  try {
    await db.accessRateLimit.deleteMany({ where: { resetAt: { lt: now } } });
  } catch (error) {
    logUnexpectedError(error, "rateLimit.pruneExpiredCounters");
  }
}
