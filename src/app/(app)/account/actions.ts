"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import type { ActionResult } from "@/app/(app)/business/actions";
import { authErrorMessage, DELETE_WORD, isValidName, NAME_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/rules";
import { getAuth, isDemoSession } from "@/lib/auth/server";
import { DEMO_REFUSAL } from "@/lib/demo";
import { deleteMyAccount, renameMyAccount } from "@/lib/data/my-business";

const BAD_NAME = `Enter your name, up to ${NAME_MAX_LENGTH} characters.`;
const WRONG_PASSWORD = "That isn’t your current password. Check it and try again.";

export async function renameAction(name: unknown): Promise<ActionResult> {
  if (await isDemoSession()) return DEMO_REFUSAL;
  if (!isValidName(name)) return { ok: false, message: BAD_NAME };
  if (!(await renameMyAccount(name))) return { ok: false, message: "Your name couldn’t be saved. Reload the page and try again." };
  refresh();
  return { ok: true, value: null };
}

const passwordSchema = z.object({ currentPassword: z.string(), newPassword: z.string() });

// Better Auth checks the current password, saves the new one and signs out every other device
export async function changePasswordAction(input: unknown): Promise<ActionResult> {
  if (await isDemoSession()) return DEMO_REFUSAL;
  const parsed = passwordSchema.safeParse(input);
  if (!parsed.success || !parsed.data.currentPassword) return { ok: false, message: "Enter your current password." };
  const { currentPassword, newPassword } = parsed.data;
  if (newPassword.length < PASSWORD_MIN_LENGTH) return { ok: false, message: `Use at least ${PASSWORD_MIN_LENGTH} characters for your new password.` };
  if (newPassword.length > PASSWORD_MAX_LENGTH) return { ok: false, message: `Use ${PASSWORD_MAX_LENGTH} characters or fewer for your new password.` };
  try {
    await getAuth().api.changePassword({ body: { currentPassword, newPassword, revokeOtherSessions: true }, headers: await headers() });
  } catch (error) {
    const code = (error as { body?: { code?: string } }).body?.code;
    if (code === "INVALID_PASSWORD") return { ok: false, message: WRONG_PASSWORD };
    return { ok: false, message: authErrorMessage({ code }) };
  }
  return { ok: true, value: null };
}

const deleteSchema = z.object({ confirm: z.string(), password: z.string() });

// Removes the owner and everything they own, then clears the session cookie
export async function deleteAccountAction(input: unknown): Promise<ActionResult> {
  if (await isDemoSession()) return DEMO_REFUSAL;
  const parsed = deleteSchema.safeParse(input);
  if (!parsed.success || parsed.data.confirm.trim() !== DELETE_WORD) return { ok: false, message: `Type ${DELETE_WORD} in capital letters to confirm.` };
  if (!parsed.data.password) return { ok: false, message: "Enter your password." };
  if (!(await deleteMyAccount(parsed.data.password))) return { ok: false, message: WRONG_PASSWORD };
  try {
    await getAuth().api.signOut({ headers: await headers() });
  } catch {
    // The session row is already gone with the account
  }
  return { ok: true, value: null };
}
