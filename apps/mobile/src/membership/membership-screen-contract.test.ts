import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (relative: string) => readFileSync(new URL(`../../${relative}`, import.meta.url), "utf8");

test("Account opens the native membership destination instead of embedding a dead summary", () => {
  const account = read("app/(app)/(tabs)/hq.tsx");
  assert.match(account, /label="Membership"/);
  assert.ok(account.includes('router.push("/(app)/account/membership")'));
  assert.doesNotMatch(account, /expandedDestination === "membership"/);
  assert.doesNotMatch(account, /Linking\.openURL|WebBrowser|bourbonsignal\.com\/pricing/);
});

test("membership cards keep live pricing and purchase directly through the guarded coordinator", () => {
  const screen = read("app/(app)/account/membership.tsx");
  const plans = read("src/membership/membership-plans.ts");
  assert.match(screen, /YOUR MEMBERSHIP/);
  assert.match(plans, /name: "Free"/);
  assert.doesNotMatch(plans, /name: "Standard"/);
  assert.match(plans, /name: "Barrel Proof"/);
  assert.match(plans, /name: "Founder"/);
  assert.doesNotMatch(screen, /Annual|annual/);
  assert.doesNotMatch(screen, /pathname: "\/\(app\)\/account\/membership\/\[tier\]"/);
  assert.match(screen, /await purchases\.purchase\(productId\)/);
  assert.match(screen, /purchases\.eligibleProductIds\.includes\(productId\)/);
  assert.match(screen, /operationLock\.current/);
  assert.match(screen, /action\?\.kind !== "upgrade"/);
  assert.match(screen, /profile \? membershipActionFor/);
  assert.doesNotMatch(screen, /profile\?\.membership\.tier \|\| "free"/);
  assert.doesNotMatch(screen, /Stripe Checkout|checkout\/continue|bourbonsignal\.com\/pricing/);
  assert.match(screen, /usePurchases\(\)/);
  assert.match(screen, /useEffect\(\(\) => \{\s*if \(purchases\.profile\) setProfile\(purchases\.profile\);\s*\}, \[purchases\.profile\]\)/);
  assert.match(screen, /localizedPrice/);
  assert.doesNotMatch(screen, /hasIntroductoryOffer|monthlyTrialIsEligible|getMembershipTrialEligibility|trialEligibility|7-day trial|Eligible 7-day/);
  assert.doesNotMatch(screen, /Standard Proof|Bottled in Bond/);
});

test("plan review uses native purchases but fails closed until server reconciliation is ready", () => {
  const screen = read("app/(app)/account/membership/[tier].tsx");
  assert.match(screen, /Renews automatically unless canceled/);
  assert.match(screen, /load purchase options/);
  assert.match(screen, /Restore purchases/);
  assert.match(screen, /purchase\(productId\)/);
  assert.match(screen, /restore\(\)/);
  assert.match(screen, /localizedPrice/);
  assert.doesNotMatch(screen, /hasIntroductoryOffer|monthlyTrialIsEligible|getMembershipTrialEligibility|trialEligibility|7-day trial|Eligible 7-day/);
  assert.doesNotMatch(screen, /authoritative server profile|reconciles it/);
  assert.match(screen, /Platform\.OS/);
  assert.match(screen, /billing.disclosure/);
  assert.match(screen, /membershipBillingPresentation/);
  assert.match(screen, /plan\.tier === "free"/);
  assert.match(screen, /Free membership\. No payment or renewal\./);
  assert.match(screen, /canceled before the next billing date/);

  assert.match(screen, /disabled/);
  assert.match(screen, /Existing Founder memberships are honored here/);
  assert.match(screen, /deriveMobileMembershipLifecycle/);
  assert.match(screen, /billing.managementLabel/);
  assert.match(screen, /useSubscriptionManagement/);
  assert.ok(screen.includes('router.push("/(app)/account/delete")'));
  assert.ok(screen.includes('router.push("/(app)/account/privacy")'));
  assert.ok(screen.includes('router.push("/(app)/account/terms")'));
  assert.ok(screen.includes('router.push("/(app)/account/support")'));
  assert.doesNotMatch(screen, /Stripe Checkout|checkout\/continue|bourbonsignal\.com\/pricing/);
  assert.doesNotMatch(screen, /Standard Proof|Bottled in Bond|Bottle Check/);
});

test("Store review paywall leads with benefits and groups localized price, renewal terms, and purchase action", () => {
  const screen = read("app/(app)/account/membership/[tier].tsx");
  const purchaseCardStart = screen.indexOf('<View style={styles.purchaseCard}>');
  const benefitsStart = screen.indexOf('<View style={styles.featuresCard}>');
  const purchaseAction = screen.indexOf('onPress={() => void buy()}');

  assert.ok(purchaseCardStart >= 0, "the StoreKit offer card must exist");
  assert.ok(benefitsStart >= 0 && benefitsStart < purchaseCardStart && purchaseAction > purchaseCardStart,
    "benefits lead into the StoreKit offer card, which contains the purchase action");
  assert.match(screen, /membershipDisplayPrice\(storeProduct\.localizedPrice\)/);
  assert.match(screen, /Renews automatically unless canceled at least 24 hours before the current period ends/);
  assert.match(screen, /Upgrade to Barrel Proof/);
  assert.match(screen, /`Purchase \$\{plan\.name\} for \$\{storeProduct\.localizedPrice\} per \$\{storeProduct\.localizedPeriod\}`/);
  assert.match(screen, /accessibilityLabel=\{purchaseAccessibilityLabel\}/);
});

test("the authenticated app tree owns the purchase provider and no paywall UI dependency", () => {
  const layout = read("app/_layout.tsx");
  const packageJson = read("package.json");
  assert.match(layout, /PurchasesProvider/);
  assert.match(packageJson, /"react-native-purchases": "10\.9\.1"/);
  assert.doesNotMatch(packageJson, /react-native-purchases-ui/);
});

test("the purchase provider defers automatic recognition and loads prices only on membership routes", () => {
  const provider = read("src/membership/PurchasesProvider.tsx");
  const planScreen = read("app/(app)/account/membership/[tier].tsx");
  assert.match(provider, /setTimeout\(recognize, 1_200\)/);
  assert.match(provider, /coordinator\.recognizeSession\(sessionRef\.current\)/);
  assert.doesNotMatch(provider, /loadDefaultOffering|syncPurchases/);
  assert.match(planScreen, /Refresh purchase status/);
  for (const screen of [planScreen, read("app/(app)/account/membership.tsx")]) {
    assert.match(screen, /useEffect\(\(\) => \{ void refreshPurchases\(\); \}, \[refreshPurchases\]\)/,
      "entering either membership route must load live products without a manual refresh");
  }
  assert.match(provider, /const refresh = useCallback/,
    "purchase-state updates must not create a new refresh effect dependency");
});

test("native legal copy covers Apple and RevenueCat purchase handling without retired product wording", () => {
  const terms = read("app/(app)/account/terms.tsx");
  const privacy = read("app/(app)/account/privacy.tsx");
  const shared = readFileSync(new URL('../../../../shared/legal-content.ts', import.meta.url), 'utf8');
  assert.match(terms, /TERMS_SECTIONS/);
  assert.match(privacy, /PRIVACY_SECTIONS/);
  assert.match(shared, /Paid subscriptions renew automatically unless you cancel/);
  assert.match(shared, /Memberships and billing/);
  assert.match(shared, /App Store/);
  assert.match(shared, /RevenueCat/);
  assert.match(shared, /subscription status/);
  assert.doesNotMatch(`${terms}\n${privacy}\n${shared}`, /Bottle Check|Standard Proof|Bottled in Bond/);
});

test("existing Stripe memberships do not display Apple prices or assume a monthly billing term",()=>{
 const screen=read("app/(app)/account/membership.tsx");
 assert.match(screen,/founder \|\| managementOnly \? undefined : purchases.products.find/);
 assert.match(screen,/billing.cardBilling/);
 assert.match(screen,/managementOnly.*management.manage/s);
});

test("membership displays provider-confirmed pricing and keeps the legacy rate separate", () => {
 const screen=read("app/(app)/account/membership.tsx");
 assert.match(screen, /membershipDisplayPrice\(product\.localizedPrice\)/);
 assert.doesNotMatch(screen, /style=\{styles.price\}>\$6<\/Text>/);
 assert.match(screen, /Your early-member billing rate:/);
 assert.doesNotMatch(screen, /style=\{styles.price\}>\{profile.membership.grandfatheredRate\}/);
});

test('Founders have a lifetime confirmation rather than a monthly purchase card', () => {
 const screen=read('app/(app)/account/membership.tsx');
 assert.match(screen,/You’re a founding member\./);
 assert.match(screen,/founder \? <View style=\{styles.track\}>[\s\S]*Lifetime access[\s\S]*: profile \? <View/);
 assert.match(screen,/!founder && profile \? <Text style=\{styles.fine\}>\{billing.disclosure\}/);
 assert.match(screen,/!founder && !managementOnly && management.provider/);
});

test('membership backdrop continues behind a transparent header with measured content spacing', () => {
 const screen=read('app/(app)/account/membership.tsx');
 assert.match(screen,/headerTransparent: true/);
 assert.match(screen,/headerStyle: \{ backgroundColor: 'transparent' \}/);
 assert.match(screen,/useHeaderHeight\(\)/);
 assert.match(screen,/paddingTop: headerHeight \+ 14/);
 assert.match(screen,/contentInsetAdjustmentBehavior="never"/);
});
