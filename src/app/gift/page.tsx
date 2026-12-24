"use client";

import { useRef, useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { useAuth } from "@/lib/auth";
import { GIFT_PLANS } from "@/lib/gifts";
import styles from "./gift.module.css";

const plan = GIFT_PLANS.founder_lifetime_gift;
const price = "$" + plan.amountCents / 100;

async function post(path: string, body: unknown) {
  const response = await fetch(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || "We couldn’t start checkout. Please try again.");
  return result;
}

export default function GiftPage() {
  const { isSignedIn, user } = useAuth();
  const [scheduled, setScheduled] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef("");
  const inFlight = useRef(false);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  async function checkout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      const fields = new FormData(event.currentTarget);
      if (String(fields.get("recipientEmail")).trim().toLowerCase() !== String(fields.get("confirmEmail")).trim().toLowerCase()) {
        throw new Error("The recipient emails don’t match. Please check both addresses.");
      }
      fields.delete("confirmEmail");
      requestId.current ||= crypto.randomUUID();
      const { orderId } = await post("/api/gifts/orders", {
        ...Object.fromEntries(fields), purchaserRequestId: requestId.current, plan: plan.id,
        deliveryMode: scheduled ? "scheduled" : "now", deliveryTimezone: timezone,
      });
      const { url } = await post("/api/gifts/checkout", { orderId });
      if (!url) throw new Error("Please try checkout again.");
      window.location.assign(url);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Please try checkout again.");
      inFlight.current = false;
      setPending(false);
    }
  }

  return <>
    <Navigation />
    <main className={styles.gift}>
      <header>
        <h1>Gift a lifetime membership</h1>
        <p className={styles.price}>{price} <span>One payment. No renewals.</span></p>
        <ul className={styles.benefits}>
          {["Unlimited bottle alerts", "Local store reports", "Unlimited collection tracking", "Numbered gold Founder badge"].map(benefit => (
            <li key={benefit}><Check size={17} aria-hidden="true" />{benefit}</li>
          ))}
        </ul>
        <p>We’ll email the recipient a link to claim their gift.</p>
      </header>
      <section className={styles.card}>
        <h2>Your details</h2>
        {!isSignedIn && <p className={styles.guest}>No account needed to send a gift.</p>}
        <form onSubmit={checkout} onChange={() => { requestId.current = ""; setError(""); }}>
          <fieldset disabled={pending}>
            <label>Your name<input name="purchaserName" required maxLength={100} autoComplete="name" defaultValue={user?.firstName || ""} /></label>
            {!isSignedIn && <label>Your email<input name="purchaserEmail" type="email" required maxLength={254} autoComplete="email" /></label>}
            <h2 className={styles.recipient}>Who’s it for?</h2>
            <p>Choose someone 21 or older who isn’t already a Founder.</p>
            <label>Recipient’s name<input name="recipientName" required maxLength={100} autoComplete="off" /></label>
            <label>Recipient’s email<input name="recipientEmail" type="email" required maxLength={254} autoComplete="off" /></label>
            <label>Confirm recipient’s email<input name="confirmEmail" type="email" required maxLength={254} autoComplete="off" /></label>
            <label>Personal note (optional)<textarea name="message" maxLength={1000} rows={3} /></label>
            <label>Email delivery<select value={scheduled ? "scheduled" : "now"} onChange={event => setScheduled(event.target.value === "scheduled")}>
              <option value="now">After payment</option><option value="scheduled">Choose a date and time</option>
            </select></label>
            {scheduled && <label>Send on or after ({timezone})<input type="datetime-local" name="scheduledLocalDateTime" required /></label>}
            <p>Allow up to an hour for delivery.</p>
            <p>Existing subscriptions keep renewing until the recipient cancels them.</p>
            {error && <p role="alert" className={styles.error}>{error}</p>}
            <button className={styles.action} type="submit">{pending ? "Opening checkout…" : `Continue to checkout · ${price}`}</button>
          </fieldset>
        </form>
      </section>
      <p className={styles.note}>Received a gift? Use the link in your email. <a href="/support">Get help</a></p>
    </main>
    <Footer />
  </>;
}
