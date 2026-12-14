"use client";

import { useState } from "react";
import { useAuth } from "@/lib/auth";
import styles from "../../gift.module.css";

export default function RedemptionClient({ token, redirectUrl }: { token: string; redirectUrl: string }) {
  const { isLoaded, isSignedIn, user } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [founder, setFounder] = useState(false);
  const destination = encodeURIComponent(redirectUrl);

  async function redeem() {
    if (!isLoaded || !isSignedIn || pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/gifts/redeem", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }),
      });
      const result = await response.json();
      if (!response.ok) { setError(result.error || "We couldn’t redeem this gift."); return; }
      setFounder(Boolean(result.founderNumber));
      setSuccess(result.founderNumber ? `You’re Founder #${result.founderNumber}. Your lifetime membership is active.`
        : result.accessExpiresAt ? `Your membership is active through ${new Date(result.accessExpiresAt).toLocaleDateString()}.` : "Your gift is active.");
      await user?.reload().catch(() => undefined);
    } catch {
      setError("We couldn’t confirm your gift. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return <section className={styles.card} style={{ width: "min(560px,100%)", overflowWrap: "anywhere" }}>
    <h1 style={{ fontFamily: "var(--font-playfair)", fontSize: 38 }}>{success ? "Gift redeemed" : "Redeem your gift"}</h1>
    {success ? <>
      <p role="status">{success}</p>
      <a className={styles.action} href={founder ? "/settings#shipping" : "/dashboard"}>{founder ? "Claim your numbered glass" : "Go to dashboard"}</a>
    </> : <>
      <p>Use the account whose verified primary email received this gift. Only the recipient can redeem it.</p>
      {!isLoaded ? <p role="status">Checking your account…</p> : isSignedIn ? <>
        <p>Signed in as {user?.primaryEmailAddress?.emailAddress}</p>
        <button className={styles.action} type="button" onClick={redeem} disabled={pending}>{pending ? "Redeeming…" : "Redeem gift"}</button>
      </> : <>
        <a className={styles.action} href={`/sign-in?signup_intent=paid&redirect_url=${destination}`}>Sign in to redeem</a>
        <p><a href={`/sign-up?intent=paid&redirect_url=${destination}`}>Create a free account</a></p>
      </>}
      {error && <p className={styles.error} role="alert">{error} <a href="/support">Get help</a></p>}
    </>}
    <p>Already subscribed? Cancel renewal separately to avoid future charges.</p>
  </section>;
}
