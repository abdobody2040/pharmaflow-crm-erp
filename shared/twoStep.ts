/** `managers` is everyone whose role sees more than their own work. */
export const twoStepPolicies = ["optional", "managers", "everyone"] as const;
export type TwoStepPolicy = (typeof twoStepPolicies)[number];

export const twoStepRequired = (
  policy: TwoStepPolicy | undefined,
  role: string
) => policy === "everyone" || (policy === "managers" && role !== "rep");

export const TWO_STEP_SETUP_NEEDED =
  "Your company requires two-step sign-in. Set it up first.";
