"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import styles from "../gift.module.css";

type GiftStatus = {
  recipientName: string;
  plan: string;
  paymentStatus: string;
  deliveryStatus: string;
  scheduledDeliveryAt: string | null;
  redeemedAt: string | null;
};

function GiftStatusContent() {
  const search = useSearchParams();
  const order = search.get("order") || "";
  const returning = search.get("return") === "1";
  const [status, setStatus] = useState<GiftStatus | null>(null);
  const [error, setError] = useState("");
  const [resuming, setResuming] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let retries = 0;
    async function refresh() {
      try {
        if (!order) throw new Error();
        const response = await fetch(`/api/gifts/status?order=${encodeURIComponent(order)}`, { cache: "no-store" });
        if (!response.ok) throw new Error();
        const body: GiftStatus = await response.json();
        if (stopped) return;
        setStatus(body);
        if (returning && ["pending", "checkout_open"].includes(body.paymentStatus) && retries++ < 12) {
          timer = setTimeout(refresh, 2500);
        }
      } catch {
        if (!stopped) setError("Open this link in the browser you used at checkout. If you bought the gift while signed in, use that account.");
      }
    }
    setStatus(null);
    setError("");
    void refresh();
    return () => { stopped = true; clearTimeout(timer); };
  }, [order, returning]);

  async function resumeCheckout() {
    if (!order || resuming) return;
    setResuming(true);
    setError("");
    try {
      const response = await fetch("/api/gifts/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: order }),
      });
      const result = await response.json();
      if (response.ok && result.url) { window.location.assign(result.url); return; }
      setError(result.error || "Unable to resume checkout.");
    } catch {
      setError("We couldn’t resume checkout. Please try again.");
    }
    setResuming(false);
  }

  const paid = status?.paymentStatus === "funded";
  const waiting = status && ["pending", "checkout_open"].includes(status.paymentStatus);
  const canResume = status?.plan === "founder_lifetime_gift"
    && ((!returning && waiting) || ["expired", "failed"].includes(status.paymentStatus));
  const sent = status?.deliveryStatus === "delivered";
  const title = paid ? status.redeemedAt ? "Gift redeemed" : sent ? "Gift email sent" : "Payment received"
    : canResume ? "Checkout paused" : status?.paymentStatus === "refunded" ? "Gift refunded"
      : waiting ? "Confirming payment" : "Gift status";

  return <>
    <Navigation />
    <main style={{ minHeight: "78vh", padding: "144px 18px 64px" }}>
      <section className={styles.card} style={{ maxWidth: 580, margin: "auto", overflowWrap: "anywhere" }} aria-live="polite">
        <h1 style={{ fontFamily: "var(--font-playfair)", fontSize: 38 }}>{title}</h1>
        {status && <p>Gift for {status.recipientName}</p>}
        {paid && !sent && !status.redeemedAt && <p>
          {["failed", "suppressed"].includes(status.deliveryStatus) ? "Email delivery needs attention. Please contact support."
            : status.scheduledDeliveryAt ? `We’ll send their link on or after ${new Date(status.scheduledDeliveryAt).toLocaleString()}.`
              : "We’ll send their link by email. Please allow up to an hour."}
        </p>}
        {waiting && returning && <p>We’re waiting for confirmation from Stripe. You can refresh this page to check again. Please don’t pay a second time.</p>}
        {status?.paymentStatus === "disputed" && <p>Payment is under review. Please contact support for help.</p>}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {canResume && <button type="button" className={styles.action} onClick={resumeCheckout} disabled={resuming}>{resuming ? "Opening checkout…" : "Resume checkout"}</button>}
        <p><a href="/gift">Return to gifts</a> · <a href="/support">Get help</a></p>
      </section>
    </main>
    <Footer />
  </>;
}

export default function GiftStatusPage() {
  return <Suspense fallback={null}><GiftStatusContent /></Suspense>;
}
