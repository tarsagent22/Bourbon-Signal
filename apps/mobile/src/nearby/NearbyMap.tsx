import { Text, View } from "react-native";
import type { NearbyMapProps } from "./map-model";
export default function NearbyMap(_: NearbyMapProps) {
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: "#171411",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: "#B9AA98" }}>
        Use List to explore nearby stores.
      </Text>
    </View>
  );
}
