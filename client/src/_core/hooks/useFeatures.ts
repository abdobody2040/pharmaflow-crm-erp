import type { Feature } from "@shared/features";
import { useAuth } from "./useAuth";

/** Tells whether the platform operator opened a feature for this person's company. */
export function useFeatures() {
  const { user } = useAuth();
  return (feature: Feature) => user?.features.includes(feature) ?? false;
}
