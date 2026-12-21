import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useMobileApi } from "../hooks/useMobileApi";
import { radarPushDeviceId, radarPushPermission } from "../push/push-registration";
import { colors } from "../theme";

export function WatchTest() {
  const api = useMobileApi();
  const pending = useRef(false);
  const [status, setStatus] = useState("");
  const [sending, setSending] = useState(false);
  async function send() {
    if (pending.current) return;
    pending.current = true;
    setStatus(""); setSending(true);
    try {
      if (await radarPushPermission() !== "granted") {
        setStatus("Allow notifications in phone settings first.");
        return;
      }
      const response = await api.checkWatch("test", await radarPushDeviceId());
      setStatus(response.result === "accepted"
        ? "Test sent. Look for a Bourbon Signal notification. If it doesn’t appear, check your notification settings."
        : "Couldn’t confirm the test. Check your watch and phone settings.");
    } catch (error) {
      const status = (error as { status?: number })?.status;
      setStatus(status === 429 ? "Wait a minute before testing again." :
        "Couldn’t confirm the test. Check your area, watch and phone settings, then try again in a minute.");
    } finally {
      pending.current = false; setSending(false);
    }
  }
  return <View>
    <Pressable accessibilityRole="button" disabled={sending} style={{minHeight:48,justifyContent:"center"}}
      onPress={() => void send()}>
      <Text style={{color:colors.accent,fontWeight:"700",fontSize:16}}>{sending ? "Sending…" : "Send a test to this phone"}</Text>
    </Pressable>
    {status ? <Text accessibilityLiveRegion="polite" style={{color:colors.text,lineHeight:21}}>{status}</Text> : null}
  </View>;
}
