const options = { style: "currency", currency: "USD" } as const;
const usd = new Intl.NumberFormat("en-US", options);
const signedUsd = new Intl.NumberFormat("en-US", { ...options, signDisplay: "always" });

export const formatCurrency = usd.format;
export const formatSignedCurrency = signedUsd.format;
