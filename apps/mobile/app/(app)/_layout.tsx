import { useAuth } from "@clerk/expo";
import { Stack } from "expo-router";
import { useRef } from "react";
import { colors } from "../../src/theme";
import { PushMaintenance } from "../../src/push/PushResponseHandler";
import { ProfileHeader } from "../../src/components/ProfileBackButton";
import { useMobileActivity } from "../../src/activity/useMobileActivity";

const profileOptions = { title: "Bottle Profile", header: () => <ProfileHeader /> };

export default function AppLayout() {
  const { userId, sessionId } = useAuth();
  useMobileActivity();
  const signedInIdentity = useRef("");
  if (userId && sessionId) signedInIdentity.current = `${userId}:${sessionId}`;
  // Root Stack.Protected removes the member routes and their history on logout.
  // Retain the last identity during dismissal, but reset for a new account.
  return (
    <><PushMaintenance key={signedInIdentity.current} /><Stack key={signedInIdentity.current} screenOptions={{ contentStyle: { backgroundColor: colors.background }, headerStyle: { backgroundColor: colors.surface }, headerTintColor: colors.text, headerShadowVisible: false, headerBackButtonDisplayMode: "minimal" }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="first-run" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="setup" options={{ title: "Getting started" }} />
      <Stack.Screen name="bottle-check" options={{ presentation: "modal", title: "Bottle Check", headerShown: false }} />
      <Stack.Screen name="scan-post" options={{ presentation: "modal", title: "Scan for your post", headerShown: false }} />
      <Stack.Screen name="scan-shelf" options={{ presentation: "modal", title: "Scan to My Shelf", headerShown: false }} />
      <Stack.Screen name="bottle/[id]" options={profileOptions} />
      <Stack.Screen name="signal/[id]" options={profileOptions} />
      <Stack.Screen name="cellar/add" options={{ presentation: "modal", title: "Add bottle" }} />
      <Stack.Screen name="account/rewards" options={{ title: "Rewards & Badges", headerBackButtonDisplayMode: "minimal" }} />
      <Stack.Screen name="account/redeem" options={{ title: "Redeem reward", headerBackButtonDisplayMode: "minimal" }} />
      <Stack.Screen name="account/profile" options={{ title: "Edit profile", headerBackButtonDisplayMode: "minimal" }} />
      <Stack.Screen name="account/executive-office" options={{ title: "Executive Office", headerBackTitle: "HQ" }} />
      <Stack.Screen name="account/admin" options={{title:"Admin"}} />
      <Stack.Screen name="nearby" options={{title:"Nearby",headerBackButtonDisplayMode:"minimal"}} />
      <Stack.Screen name="account/coverage" options={{title:"Coverage"}} />
      <Stack.Screen name="account/feedback" options={{title:"Feedback & Support"}} />
      <Stack.Screen name="account/support" options={{ title: "Support" }} />
      <Stack.Screen name="account/privacy" options={{ title: "Privacy" }} />
      <Stack.Screen name="account/delete" options={{ title: "Delete account" }} />
      <Stack.Screen name="account/terms" options={{ title: "Terms" }} />
      <Stack.Screen name="account/membership" options={{ title: "Membership", headerBackTitle: "Account", headerBackButtonDisplayMode: "minimal" }} />
      <Stack.Screen name="account/membership/[tier]" options={{ title: "Review membership", headerBackTitle: "Plans", headerBackButtonDisplayMode: "minimal" }} />
    </Stack></>
  );
}
