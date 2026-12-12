import Link from "next/link";
import LegalPage from "@/components/LegalPage";
import { SUPPORT_EMAIL, SUPPORT_INTRO, SUPPORT_TOPICS } from "../../../shared/support-content";

export const metadata = { title: "Support — Bourbon Signal" };

export default function SupportPage() {
  return <LegalPage title="How can we help?" eyebrow="Support" updated="December 12, 2026"
    intro={SUPPORT_INTRO} sections={SUPPORT_TOPICS.map(([heading, copy]) => ({ heading, body: [copy] }))}
    actions={<div style={{ display: "flex", flexWrap: "wrap", gap: 20, marginBottom: 28, color: "var(--color-accent-gold)" }}>
      <a href={"mailto:" + SUPPORT_EMAIL}>Email support →</a>
      <Link href="/coverage">Request coverage →</Link>
      <Link href="/settings">Account settings →</Link>
      <Link href="/legal/refunds">Billing help →</Link>
    </div>} />;
}
