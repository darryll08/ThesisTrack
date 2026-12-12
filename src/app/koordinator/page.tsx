import { RoleHome } from "@/components/shared/role-home";
import { requireRole } from "@/lib/auth";

export default async function KoordinatorPage() {
  await requireRole("KOORDINATOR");
  return (
    <RoleHome
      title="Koordinator TA Dashboard"
      links={[
        { href: "/koordinator/tugas-akhir", label: "Kelola Tugas Akhir" },
        { href: "/koordinator/jadwal", label: "Jadwal Ujian" },
        { href: "/koordinator/monitoring", label: "Monitoring" },
        { href: "/koordinator/analytics", label: "Analytics" },
        { href: "/koordinator/pengguna", label: "Pengguna" },
        { href: "/koordinator/prodi", label: "Program Studi" },
        { href: "/koordinator/ruangan", label: "Ruangan" },
      ]}
    />
  );
}
