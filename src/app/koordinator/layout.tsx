import { cookies } from "next/headers";
import { AppShell } from "@/components/layout/app-shell";
import { requireRole } from "@/lib/auth";
export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await requireRole("KOORDINATOR");
  const collapsed = (await cookies()).get("tt-sidebar")?.value === "collapsed";
  return <AppShell role="KOORDINATOR" nama={user.nama} email={user.email} collapsed={collapsed}>{children}</AppShell>;
}
