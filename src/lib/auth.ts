import NextAuth, { type NextAuthConfig } from "next-auth";
import type { JWT } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { authConfig } from "./auth.config";
import { loadRbac, loadRbacCached } from "./rbac";
import {
  writeActivity,
  type ActivityEntry,
} from "@/module/activity/activity.service";

// How long a token's cached copy of roles/permissions may go unchecked. This
// only governs what the *client* sees for UI gating — every server-side decision
// re-reads through `loadRbacCached` in `api-auth.ts`, so a stale token here can
// never grant access it should not have.
const RBAC_TTL_MS = 60_000;

/**
 * Records a sign-in, or a failed one, on the activity log. The one catch in
 * the app's auth path, and deliberately so: the log is a record of sign-ins,
 * not a gate on them — a logging failure (a migration not yet applied, a
 * database hiccup) must never lock anyone out or turn into a sign-in error.
 * Never pass the password.
 */
async function logSignIn(entry: Omit<ActivityEntry, "module">) {
  try {
    await writeActivity(prisma, { ...entry, module: "AUTH" });
  } catch {
    // Swallowed on purpose — see above
  }
}

type JwtParams = Parameters<
  NonNullable<NonNullable<NextAuthConfig["callbacks"]>["jwt"]>
>[0];

async function jwt({ token, user, trigger }: JwtParams): Promise<JWT | null> {
  // Sign-in: `authorize` has just loaded everything, so don't query again.
  if (user) {
    token.id = user.id as string;
    token.roles = user.roles;
    token.permissions = user.permissions;
    token.isOwner = user.isOwner;
    token.rbacAt = Date.now();
    return token;
  }

  const userId = Number(token.id ?? token.sub);
  if (!Number.isFinite(userId)) return null;

  const isStale = Date.now() - (token.rbacAt ?? 0) > RBAC_TTL_MS;
  if (trigger !== "update" && !isStale) return token;

  // `update()` from the client must see its own write, not a cached snapshot.
  const snapshot = await loadRbacCached(userId, {
    force: trigger === "update",
  });

  // Deactivated or deleted since sign-in — returning null clears the cookie.
  if (!snapshot) return null;

  token.roles = snapshot.roles;
  token.permissions = snapshot.permissions;
  token.isOwner = snapshot.isOwner;
  token.rbacAt = Date.now();

  return token;
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  ...authConfig,
  callbacks: {
    // Keeps `authorized` and `session` from the edge-safe config.
    ...authConfig.callbacks,
    jwt,
  },
  providers: [
    Credentials({
      credentials: {
        username: { type: "text" },
        password: { type: "password" },
      },
      authorize: async (credentials) => {
        const username = credentials.username as string;
        const password = credentials.password as string;

        if (!username || !password) return null;

        const user = await prisma.user.findFirst({
          where: { username, isDeleted: false },
          select: { id: true, name: true, email: true, password: true, isActive: true },
        });

        // A failed attempt records the username typed — the name the person
        // tried, which may belong to no one
        const failed = (summary: string, actorId?: number) =>
          logSignIn({ action: "SIGN_IN_FAILED", actorId, actorName: username, summary });

        if (!user) {
          await failed("Unknown username");
          return null;
        }
        if (!user.isActive) {
          await failed("Account inactive", user.id);
          return null;
        }

        const isValid = await bcrypt.compare(password, user.password);
        if (!isValid) {
          await failed("Wrong password", user.id);
          return null;
        }

        // One definition of "what this user can do", shared with every
        // server-side check.
        const access = await loadRbac(user.id);
        if (!access) return null;

        await logSignIn({
          action: "SIGN_IN",
          actorId: user.id,
          reference: username,
        });

        return {
          id: String(user.id),
          name: user.name,
          email: user.email,
          image: null,
          roles: access.roles,
          permissions: access.permissions,
          isOwner: access.isOwner,
        };
      },
    }),
  ],
});
