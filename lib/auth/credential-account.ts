import type { Prisma } from "../../generated/prisma/client";

export const CREDENTIAL_PROVIDER_ID = "credential";

type TransactionClient = Prisma.TransactionClient;

/**
 * Creates the one credential account that mirrors a new user's Argon2id hash.
 * `accountId` is the canonical user UUID so Better Auth and the app agree on
 * the identity without a second identifier.
 */
export async function createCredentialAccount(
  tx: TransactionClient,
  userId: string,
  passwordHash: string,
) {
  return tx.account.create({
    data: {
      providerId: CREDENTIAL_PROVIDER_ID,
      accountId: userId,
      userId,
      password: passwordHash,
    },
  });
}

/**
 * Keeps the credential account's password identical to `User.passwordHash`.
 * The upsert also repairs a legacy user that predates the account backfill.
 */
export async function updateCredentialPassword(
  tx: TransactionClient,
  userId: string,
  passwordHash: string,
) {
  return tx.account.upsert({
    where: {
      providerId_accountId: {
        providerId: CREDENTIAL_PROVIDER_ID,
        accountId: userId,
      },
    },
    create: {
      providerId: CREDENTIAL_PROVIDER_ID,
      accountId: userId,
      userId,
      password: passwordHash,
    },
    update: {
      userId,
      password: passwordHash,
    },
  });
}

export async function getCredentialAccount(
  tx: TransactionClient,
  userId: string,
) {
  return tx.account.findUnique({
    where: {
      providerId_accountId: {
        providerId: CREDENTIAL_PROVIDER_ID,
        accountId: userId,
      },
    },
  });
}
