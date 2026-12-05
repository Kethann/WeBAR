import type { Metadata } from "next";
import { Clock, Mail, MapPin, MessageCircle, Phone } from "lucide-react";
import { Doc, Section } from "@/components/legal/doc";
import { COMPANY } from "@/lib/company";

export const metadata: Metadata = { title: "Contact us" };

export default function ContactPage() {
  const c = COMPANY;
  const digits = c.phone.replace(/\D/g, "");
  const rows = [
    { icon: Mail, label: "Email", value: c.email, href: `mailto:${c.email}` },
    { icon: Phone, label: "Phone", value: c.phone, href: `tel:+${digits}` },
    { icon: MessageCircle, label: "WhatsApp", value: c.phone, href: `https://wa.me/${digits}` },
    { icon: Clock, label: "Hours", value: c.hours },
    { icon: MapPin, label: "Address", value: c.address },
  ];
  return (
    <Doc title="Contact us" updated={false} intro={<p>Studios, labs and guests — we usually reply within one working day.</p>}>
      <ul className="surface divide-y divide-white/8 rounded-[22px]">
        {rows.map((r) => {
          const inner = (
            <>
              <r.icon className="h-5 w-5 shrink-0 text-white/45" />
              <span className="min-w-0">
                <span className="block text-xs text-white/45">{r.label}</span>
                <span className="block break-words text-[15px] font-semibold">{r.value}</span>
              </span>
            </>
          );
          return (
            <li key={r.label}>
              {r.href ? (
                <a href={r.href} target={r.href.startsWith("https") ? "_blank" : undefined} rel="noopener" className="flex items-center gap-4 px-5 py-4 hover:bg-white/4">
                  {inner}
                </a>
              ) : (
                <div className="flex items-center gap-4 px-5 py-4">{inner}</div>
              )}
            </li>
          );
        })}
      </ul>

      <Section title="Guests">
        <p>Questions about a photo, an album or a gallery? Contact the studio that shared it — their details are at the bottom of every gallery. We’re happy to help if you can’t reach them.</p>
      </Section>

      <Section title="Grievance Officer">
        <p>
          For privacy or data complaints under the DPDP Act and IT Rules: {c.grievanceOfficer}, <a href={`mailto:${c.email}`}>{c.email}</a>. We acknowledge within 48 hours and resolve
          within 30 days.
        </p>
      </Section>

      <Section title="Business details">
        <p>
          {c.legalName}
          <br />
          {c.address}
          {c.gstin ? (
            <>
              <br />
              GSTIN {c.gstin}
            </>
          ) : null}
        </p>
      </Section>
    </Doc>
  );
}
