import "server-only";

import { headers } from "next/headers";
import { getInternalAuth } from "@/lib/auth/better-auth";
import { db } from "@/lib/db";

export type ProviderSession = {
  sessionId: string;
  userId: string;
  token: string;
};

/**
 * Sign in through Better Auth only after the application login transaction has
 * verified lockout, activation and the password. Returns the provider session
 * identity the application stores in its existing `Session` row.
 */
export async function signInWithUsername(input: {
  username: string;
  password: string;
}): Promise<ProviderSession> {
  const result = await getInternalAuth().api.signInUsername({
    body: {
      username: input.username,
      password: input.password,
    },
    headers: await headers(),
  });

  const row = await db.session.findUnique({
    where: { token: result.token },
    select: { id: true },
  });
  if (!row) {
    throw new Error(
      "Better Auth signed in without a corresponding provider session row.",
    );
  }

  return {
    sessionId: row.id,
    userId: result.user.id,
    token: result.token,
  };
}

export async function getProviderSession(): Promise<ProviderSession | null> {
  const session = await getInternalAuth().api.getSession({
    headers: await headers(),
  });
  if (!session) return null;

  return {
    sessionId: session.session.id,
    userId: session.session.userId,
    token: session.session.token,
  };
}

export async function revokeProviderSession(
  session: ProviderSession,
): Promise<void> {
  await db.session.deleteMany({ where: { id: session.sessionId } });
}
