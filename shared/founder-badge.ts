// The public serial is distinct from an account's signup-order member number.
export function founderSerial(value: unknown): string | null {
  const n = typeof value === "string" && /^\d{1,3}$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 100
    ? String(n).padStart(3, "0") : null;
}

export function membershipFounderSerial(tier: unknown, founderNumber: unknown) {
  return tier === "bottled-in-bond" ? founderSerial(founderNumber) : null;
}

export function publicFounderSerial(identity?: { kind: string; number: number } | null) {
  return identity?.kind === "founder" ? founderSerial(identity.number) : null;
}
