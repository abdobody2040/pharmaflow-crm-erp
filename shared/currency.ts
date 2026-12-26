export const companyCurrencies = ["EGP", "USD"] as const;
export type CompanyCurrency = (typeof companyCurrencies)[number];
