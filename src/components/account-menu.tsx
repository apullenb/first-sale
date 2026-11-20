import Link from "next/link";
import { getCurrentUser } from "@/lib/auth/server";
import { LogOutButton } from "./log-out-button";

// Also the app's session check: an invalid or expired session redirects to log in
export async function AccountMenu() {
  const user = await getCurrentUser();

  return (
    <div className="flex items-center gap-1">
      <span className="min-w-0 flex-1 truncate text-sm text-white/60">{user.name}</span>
      <Link
        href="/account"
        className="inline-flex min-h-11 items-center rounded-[10px] px-3 text-sm font-semibold text-white/80 underline underline-offset-4 hover:bg-white/10 hover:text-white"
      >
        Account
      </Link>
      <LogOutButton />
    </div>
  );
}
