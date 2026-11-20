import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountSettings } from "@/components/account/account-settings";
import { PageHead } from "@/components/ui";
import { getCurrentUser } from "@/lib/auth/server";

export const metadata: Metadata = { title: "Account", description: "Change your name or password, or delete your account." };

export default function AccountPage() {
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHead kicker="Your account" title="Account" lead="Change your name or password, or delete your account." />
      <Suspense fallback={<p className="text-muted">Loading your account…</p>}>
        <Settings />
      </Suspense>
    </div>
  );
}

async function Settings() {
  const user = await getCurrentUser();
  return <AccountSettings name={user.name} email={user.email} />;
}
