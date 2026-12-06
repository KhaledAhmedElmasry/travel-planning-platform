import { supportedCurrencyCodes } from './supported-currencies';

// source: docs/requirements/Mock Data UPDATED.xlsx, sheet Countries.csv, column "currency"
// (EG, AE, GB, US, FR, DE, JP, SA in sheet order).
const COUNTRY_CURRENCIES = [
  'EGP',
  'AED',
  'GBP',
  'USD',
  'EUR',
  'EUR',
  'JPY',
  'SAR',
];

// source: GEN-12 (Mandatory sheet) "seed ... supported currencies"; Project description
// updated.md section 5.1 line 131 "the supported currencies are the currency codes listed in
// the Countries.csv".
describe('supportedCurrencyCodes', () => {
  it('lists exactly the distinct currency codes of Countries.csv', () => {
    expect(supportedCurrencyCodes(COUNTRY_CURRENCIES, 'USD').sort()).toEqual([
      'AED',
      'EGP',
      'EUR',
      'GBP',
      'JPY',
      'SAR',
      'USD',
    ]);
  });

  // The platform currency (PAY-04) must itself be a supported currency, so a code outside
  // Countries.csv stops the seed. Message wording: not in source (Q0).
  it.each(['CHF', 'usd'])(
    'refuses the platform currency %s, which is not in Countries.csv',
    (code) => {
      expect(() => supportedCurrencyCodes(COUNTRY_CURRENCIES, code)).toThrow(
        new Error(
          `PLATFORM_CURRENCY ${code} is not a supported currency. Use one of the currency codes in Countries.csv: AED, EGP, EUR, GBP, JPY, SAR, USD (GEN-12).`,
        ),
      );
    },
  );
});
