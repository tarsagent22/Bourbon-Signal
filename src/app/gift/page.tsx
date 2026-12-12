import Link from "next/link";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";

export default function GiftPage() {
  return <>
    <Navigation />
    <main style={{ padding: "124px 22px 72px", margin: "auto", maxWidth: 720, minHeight: "70vh" }}>
      <h1 style={{ fontFamily: "var(--font-playfair)", fontSize: "clamp(36px, 6vw, 56px)", lineHeight: 1.1 }}>Gift memberships</h1>
      <p style={{ margin: "24px 0", lineHeight: 1.7, color: "var(--color-text-secondary)" }}>
        New gift purchases are currently unavailable. Existing gift memberships and redemption links remain valid.
        To redeem a gift, use the link in your gift email.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 24, color: "var(--color-accent-gold)" }}>
        <Link href="/support">Get gift help</Link>
        <Link href="/pricing">Barrel Proof · $6/month</Link>
      </div>
    </main>
    <Footer />
  </>;
}
