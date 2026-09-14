import "server-only";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { env } from "@/env";
import { Role } from "@/generated/prisma/enums";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  signUpBodySchema,
} from "@/lib/validation/auth";
import { db } from "@/server/db";

export const auth = betterAuth({
  appName: "TrizenAI Photos",
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  database: prismaAdapter(db, { provider: "postgresql" }),

  emailAndPassword: {
    enabled: true,
    minPasswordLength: PASSWORD_MIN_LENGTH,
    maxPasswordLength: PASSWORD_MAX_LENGTH,
    autoSignIn: true,
  },

  user: {
    additionalFields: {
      // `input: false`: clients can never set these through sign-up or update-user.
      role: {
        type: [Role.ADMIN, Role.TEAM_MEMBER],
        required: false,
        defaultValue: Role.ADMIN,
        input: false,
      },
      managedById: { type: "string", required: false, input: false },
    },
  },

  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // extend the expiry at most once a day
  },

  // Counters live in Postgres so limits hold across serverless instances.
  // Better Auth only enforces rate limits in production.
  rateLimit: {
    storage: "database",
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-up/email": { window: 60, max: 5 },
    },
  },

  databaseHooks: {
    user: {
      create: {
        // Every account created through Better Auth (public sign-up) is an
        // admin of their own workspace. Team members are created server-side
        // by an admin, which does not go through this hook.
        before: async (user) => ({
          data: { ...user, role: Role.ADMIN, managedById: null },
        }),
      },
    },
  },

  hooks: {
    // Server-side validation of the public sign-up body with the same schema
    // the registration form uses (trimmed name, normalized email, length limits).
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-up/email") return;

      const parsed = signUpBodySchema.safeParse(ctx.body);
      if (!parsed.success) {
        throw new APIError("BAD_REQUEST", {
          message:
            parsed.error.issues[0]?.message ?? "Invalid sign-up details.",
        });
      }
      return { context: { body: { ...ctx.body, ...parsed.data } } };
    }),
  },

  // Must stay last: lets Server Actions that call auth.api set cookies.
  plugins: [nextCookies()],
});
