import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
export function RoleHome({ title, links = [] }: { title: string; links?: { href: string; label: string }[] }) {
  return <main><PageHeader eyebrow="OPERASIONAL AKADEMIK" title={title}/><div className="dashboard-split">{links.map((link,index) => <section className="editorial-section" key={link.href}><p className="eyebrow">0{index+1} / AKADEMIK</p><h2>{link.label}</h2><Link className="action-link" href={link.href}>Buka {link.label.toLowerCase()} ↗</Link></section>)}</div></main>;
}
