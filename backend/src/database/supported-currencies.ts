// GEN-12, PDF section 5.1: the supported currencies are the currency codes listed in
// Countries.csv, nothing else. The platform currency (PAY-04) must be one of them, so the
// seed stops with a clear message instead of adding a code that is not in the dataset.
export function supportedCurrencyCodes(
  countryCurrencies: string[],
  platformCurrency: string,
): string[] {
  const codes = [...new Set(countryCurrencies)];
  if (!codes.includes(platformCurrency)) {
    throw new Error(
      `PLATFORM_CURRENCY ${platformCurrency} is not a supported currency. Use one of the currency codes in Countries.csv: ${[...codes].sort().join(', ')} (GEN-12).`,
    );
  }
  return codes;
}
