const { test } = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { moduleFrom } = require("./astra-security-test-helpers.cjs");

test("only numbered Founders receive a medallion, never a signup-order number", () => {
  const { founderSerial, membershipFounderSerial, publicFounderSerial } = moduleFrom("shared/founder-badge.ts");
  assert.equal(membershipFounderSerial("bottled-in-bond", 1), "001");
  assert.equal(membershipFounderSerial("bottled-in-bond", "025"), "025");
  assert.equal(publicFounderSerial({ kind: "founder", number: 100 }), "100");
  assert.equal(publicFounderSerial({ kind: "member", number: 25 }), null);
  for (const tier of ["free", "standard", "barrel"]) assert.equal(membershipFounderSerial(tier, 25), null);
  for (const value of [undefined, null, true, 0, 101, -2, 3.5, "2e1", "1.5", "25x"]) assert.equal(founderSerial(value), null);
});

test("web settings only advertises Founder status for a numbered lifetime membership", () => {
  const user = { id: "fixture" };
  const stubs = {
    react: React, "react/jsx-runtime": require("react/jsx-runtime"),
    "@clerk/nextjs": { useUser: () => ({ user, isSignedIn: true, isLoaded: true }), useClerk: () => ({}) },
    "./settings.module.css": {}, "./FounderBadge.module.css": {},
    "../../shared/founder-seal.png": {}, "../../shared/founder-mark.png": {}, "next/image": () => null,
  };
  for (const key of ["Navigation", "Footer", "MemberShippingProfile", "MemberReferralLink"]) stubs["@/components/" + key] = () => null;
  stubs["@/lib/entitlements"] = moduleFrom("src/lib/entitlements.ts", stubs);
  stubs["@/lib/auth"] = moduleFrom("src/lib/auth.ts", stubs);
  stubs["@/components/FounderBadge"] = moduleFrom("src/components/FounderBadge.tsx", stubs);
  const Settings = moduleFrom("src/app/settings/SettingsPageClient.tsx", stubs).default;
  const render = metadata => {
    user.publicMetadata = { memberNumber: 17, memberNumberVersion: "signup-order-v1", ...metadata };
    return renderToStaticMarkup(React.createElement(Settings));
  };
  const lifetime = { tier: "bottled-in-bond", plan: "bib_lifetime", membershipStatus: "lifetime" };
  for (const metadata of [
    { tier: "free" }, { tier: "standard", membershipStatus: "active" },
    { tier: "barrel", plan: "barrel_monthly", membershipStatus: "active", founderNumber: 8 }, lifetime,
  ]) assert.doesNotMatch(render(metadata), /Founder #|Founding member/);
  const html = render({ ...lifetime, founderNumber: 8 });
  assert.match(html, /Founder #008/);
  assert.doesNotMatch(html, /Founder #0?17/);
});
