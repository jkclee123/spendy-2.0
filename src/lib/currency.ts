const options = { style: "currency", currency: "USD" } as const;
const usd = new Intl.NumberFormat("en-US", options);
const signedUsd = new Intl.NumberFormat("en-US", { ...options, signDisplay: "always" });

export const formatCurrency = (amount: number) => usd.format(amount);
export const formatSignedCurrency = (amount: number) => signedUsd.format(amount);
