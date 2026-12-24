import Image from "next/image";
import mark from "../../shared/founder-mark.png";
import seal from "../../shared/founder-seal.png";
import styles from "./FounderBadge.module.css";

export function FounderMark({ size = 24 }: { size?: number }) {
  return <Image src={mark} width={size} height={size} unoptimized alt="" />;
}

export function FounderBadge({ serial, compact = false }: { serial: string; compact?: boolean }) {
  if (compact) return (
    <span className={styles.compact}>
      <FounderMark /> Founder #{serial}
    </span>
  );
  return (
    <div className={styles.pass}>
      <div className={styles.medal} aria-hidden="true">
        <Image src={seal} unoptimized width={104} height={104} alt="" />
        <b>#{serial}</b>
      </div>
      <div className={styles.info}>
        <div className={styles.kicker}>Founding member</div>
        <strong>Founder #{serial}</strong>
        <div className={styles.caption}>Lifetime access</div>
      </div>
    </div>
  );
}
