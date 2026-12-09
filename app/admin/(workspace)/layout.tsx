import type { ReactNode } from "react";
import { AdminShell } from "@/components/AdminShell";
import { AccessGate, AccountActions } from "@/components/AccessGate";
import { requireArea } from "@/lib/access";
import { holdsRole } from "@/lib/request/roles";

export const dynamic = "force-dynamic";

/** Guards everything in the editorial workspace. Signed-out visitors are sent to /admin/sign-in. */
export default async function AdminWorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  const access = await requireArea("admin");
  if (access.kind === "denied" && access.viewer.roles.status !== "ok")
    return (
      <AdminShell>
        <AccessGate alert title="Access can't be checked" actions={<AccountActions reloadLabel="Try again" />}>
          <p>
            {access.viewer.roles.status === "not-connected"
              ? "Editor access is managed by the game backend, which is not connected to this website yet."
              : "Editor access couldn't be checked because the game backend didn't answer. Please try again in a moment."}
          </p>
          <p>Signed in as {access.viewer.principal.displayName}.</p>
        </AccessGate>
      </AdminShell>
    );
  // D8: an admin whose email is not confirmed yet only needs to sign in again after confirming it.
  if (access.kind === "denied" && !access.viewer.user.emailVerified && holdsRole(access.viewer.roles, "admin"))
    return (
      <AdminShell>
        <AccessGate alert title="Sign in again to confirm your email" actions={<AccountActions />}>
          <p>Your email address needs to be confirmed on a new sign-in. If you have just confirmed it, sign in again to continue.</p>
          <p>Signed in as {access.viewer.principal.displayName}.</p>
        </AccessGate>
      </AdminShell>
    );
  if (access.kind === "denied")
    return (
      <AdminShell>
        <AccessGate alert title="Access unavailable" actions={<AccountActions />}>
          <p>
            This account does not have permission to use the editorial
            workspace.
          </p>
          <p>Signed in as {access.viewer.principal.displayName}.</p>
        </AccessGate>
      </AdminShell>
    );
  return children;
}
