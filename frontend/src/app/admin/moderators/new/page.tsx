// P-49 Create moderator: /admin/moderators/new
// Part: T7 Admin dashboard
// Requirements: ACC-13
// Endpoints: POST /api/admin/moderators; GET /api/admin/providers
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-49). Use a shell and kit components (frontend/README.md).
import type { Metadata } from "next";
import { CreateModeratorForm } from "@/components/app/admin/create-moderator-form";
import { PageHeader } from "@/components/app/page-header";
import { DashboardShell } from "@/components/layout/dashboard-shell";
import { getUnreadCount, requireUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Create moderator", robots: { index: false } };

export default async function Page() {
  const user = await requireUser(["admin"]);
  const unread = await getUnreadCount();

  return (
    <DashboardShell user={user} unreadNotifications={unread}>
      <div className="grid gap-6">
        <PageHeader title="Create moderator" />
        <CreateModeratorForm />
      </div>
    </DashboardShell>
  );
}
