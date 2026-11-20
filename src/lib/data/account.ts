import "server-only";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { users, verifications } from "@/db/schema";
import { isValidName } from "@/lib/auth/rules";

// The owner's own sign-in record. Pages call my-business.ts instead.

// Same rule as sign-up; false when the name isn't allowed
export async function renameOwner(db: Db, ownerId: string, name: unknown): Promise<boolean> {
  if (!isValidName(name)) return false;
  const rows = await db.update(users).set({ name: name.trim(), updatedAt: new Date() }).where(eq(users.id, ownerId)).returning();
  return rows.length > 0;
}

// Every owner table cascades from users (sessions, sign-in, business and all its rows, file bytes included)
export async function deleteAccountForOwner(db: Db, ownerId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Password-reset tokens store the user id as their value
    await tx.delete(verifications).where(eq(verifications.value, ownerId));
    const rows = await tx.delete(users).where(eq(users.id, ownerId)).returning();
    return rows.length > 0;
  });
}
