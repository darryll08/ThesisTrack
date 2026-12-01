import { cookies } from "next/headers";
import { AppShell } from "@/components/layout/app-shell";
import { requireAdmin } from "@/lib/auth";
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin();
  const collapsed = (await cookies()).get("tt-sidebar")?.value === "collapsed";
  return <AppShell role="ADMIN" nama={user.nama} email={user.email} collapsed={collapsed}>{children}</AppShell>;
}
