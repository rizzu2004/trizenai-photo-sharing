import "server-only";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { Role } from "@/generated/prisma/enums";
import { auth } from "@/server/auth/auth";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from "@/server/errors";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  managedById: string | null;
};

const ROLES: readonly string[] = Object.values(Role);

/**
 * Narrows the Better Auth session user to the fields the app relies on.
 * An unknown role fails closed: the user is treated as signed out.
 */
export function toSessionUser(user: {
  id: string;
  name: string;
  email: string;
  role?: string | null;
  managedById?: string | null;
}): SessionUser | null {
  if (!user.role || !ROLES.includes(user.role)) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role as Role,
    managedById: user.managedById ?? null,
  };
}

/** The signed-in user for this request, or null. Deduplicated per request. */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  return session ? toSessionUser(session.user) : null;
});

/** For pages and layouts: redirects to the login page when signed out. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * For admin-only pages. Non-admins get a 404 rather than a 403 so the page
 * does not reveal that it exists. (Mutations enforce roles in the service
 * layer and return 403 there.)
 */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== Role.ADMIN) notFound();
  return user;
}

/**
 * For Server Actions and Route Handlers: throws a 401 error instead of
 * redirecting, so callers can return a proper error response.
 */
export async function requireApiUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new UnauthorizedError();
  return user;
}

/**
 * For pages: turns a service's "not found" or "forbidden" into the 404 page,
 * so a page never reveals whether a resource it can't show exists.
 */
export async function orNotFound<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) {
      notFound();
    }
    throw error;
  }
}
