import { Linking } from "react-native";
import { mapsNavigationUrl, type NavigationStop } from "./routeLinks";

export async function launchNavigation(stop: NavigationStop) {
  await Linking.openURL(mapsNavigationUrl(stop));
}
