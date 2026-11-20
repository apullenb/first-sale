import type { Auth } from "./config";
import { PASSWORD_MAX_LENGTH } from "./rules";

// Checks a password against the owner's stored hash, with Better Auth's own hasher
export async function passwordMatches(auth: Auth, userId: string, password: unknown): Promise<boolean> {
  if (typeof password !== "string" || !password || password.length > PASSWORD_MAX_LENGTH) return false;
  const context = await auth.$context;
  const account = await context.internalAdapter.findCredentialAccount(userId);
  if (!account?.password) return false;
  return context.password.verify({ hash: account.password, password });
}
