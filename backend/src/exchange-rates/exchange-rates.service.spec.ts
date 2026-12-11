import { ServiceUnavailableException } from '@nestjs/common';
import { ExchangeRatesService } from './exchange-rates.service';

// ITN-18: itinerary budgets are converted with the rates cached for today. The model is a test
// double that returns today's cached rates, so the expected values follow from plain arithmetic.
describe('ExchangeRatesService.convertTotals (ITN-18)', () => {
  const today = new Date().toISOString().slice(0, 10);
  const rates = new Map<string, number>([
    ['USD', 1],
    ['EGP', 3],
    ['AED', 3],
    ['SAR', 3],
    ['EUR', 0.5],
  ]);
  const cached = { rateDate: today, fetchedDate: today, rates };
  const model = {
    findOne: jest.fn(() => ({ exec: () => Promise.resolve(cached) })),
  };
  const service = new ExchangeRatesService(
    model as never,
    { get: () => undefined } as never,
  );

  it('converts every amount and rounds the total once, to cents', async () => {
    // 1 EGP + 1 AED + 1 SAR = 1/3 + 1/3 + 1/3 USD = exactly 1.00 USD.
    const result = await service.convertTotals(
      { EGP: 1, AED: 1, SAR: 1 },
      'USD',
    );
    expect(result.totals).toEqual({ USD: 1 });
    expect(result.rateDate).toBe(today);
    expect(result.stale).toBe(false);
  });

  it('converts through the base currency', async () => {
    // 10 EGP = 3.333... USD = 1.666... EUR -> 1.67 EUR.
    const result = await service.convertTotals({ EGP: 10 }, 'EUR');
    expect(result.totals).toEqual({ EUR: 1.67 });
  });

  it('answers 503 for a currency without a rate', async () => {
    // source: Project description 6.5 "unavailable exchange rates" must be handled; status code and
    // message are not in source (Q0): 503 with the currency named.
    const call = service.convertTotals({ XYZ: 1 }, 'USD');
    await expect(call).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(call).rejects.toThrow(/XYZ/);
  });
});

// ITN-18: "exchange rates fetched once per day from a configured public exchange-rate API and cached
// in the database ... If the API is unavailable, the last cached rates are used."
// source: Final_ SP1_Reviewed_Requirements UPDATED.xlsx, Mandatory row 69 (ITN-18).
describe('ExchangeRatesService rate fetching (ITN-18)', () => {
  const today = new Date().toISOString().slice(0, 10);
  const apiBody = {
    date: `${today}T10:00:00.000Z`,
    rates: { EGP: 3, EUR: 0.5 },
  };
  let fetchMock: jest.SpyInstance;

  // findOne answers `byDate` for the "today" lookup and `last` for the "last cached" lookup
  // (the one chained with .sort()).
  function build(byDate: unknown, last: unknown, apiUrl?: string) {
    const model = {
      findOne: jest.fn((filter: { fetchedDate?: string }) => {
        const result = filter.fetchedDate ? byDate : last;
        return {
          exec: () => Promise.resolve(result),
          sort: () => ({ exec: () => Promise.resolve(result) }),
        };
      }),
      findOneAndUpdate: jest.fn(() => ({
        exec: () => Promise.resolve({ saved: true }),
      })),
    };
    const service = new ExchangeRatesService(
      model as never,
      {
        get: (key: string) => (key === 'FXRATES_API_URL' ? apiUrl : undefined),
      } as never,
    );
    return { service, model };
  }

  it('calls FXRatesAPI when FXRATES_API_URL is not set', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(apiBody),
    });
    await build(null, null).service.convertTotals({ EGP: 3 }, 'USD');
    expect(String((fetchMock.mock.calls as unknown[][])[0][0])).toMatch(
      /^https:\/\/api\.fxratesapi\.com\/latest\?base=USD/,
    );
  });

  // FXF (evaluation): a wrong FXRATES_API_URL makes the call fail, so the cached rates are used.
  it('calls FXRATES_API_URL when it is set and falls back to the cached rates when it fails', async () => {
    fetchMock.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));
    const lastCached = {
      rateDate: '2020-01-01',
      fetchedDate: '2020-01-01',
      rates: new Map([
        ['USD', 1],
        ['EGP', 3],
      ]),
    };
    const { service } = build(null, lastCached, 'https://fx.invalid/latest');
    const result = await service.convertTotals({ EGP: 3 }, 'USD');
    expect(String((fetchMock.mock.calls as unknown[][])[0][0])).toMatch(
      /^https:\/\/fx\.invalid\/latest\?base=USD/,
    );
    expect(result).toMatchObject({ totals: { USD: 1 }, stale: true });
  });

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  it('calls the API once for many requests on the same day', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(apiBody),
    });
    const { service } = build(null, null);
    const first = await service.convertTotals({ EGP: 3 }, 'USD');
    const second = await service.convertTotals({ EGP: 6 }, 'USD');
    expect(first.totals).toEqual({ USD: 1 });
    expect(second.totals).toEqual({ USD: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not call the API when today already has cached rates in the database', async () => {
    const cachedToday = {
      rateDate: today,
      fetchedDate: today,
      rates: new Map([
        ['USD', 1],
        ['EGP', 3],
      ]),
    };
    const { service } = build(cachedToday, null);
    const result = await service.convertTotals({ EGP: 3 }, 'USD');
    expect(result.totals).toEqual({ USD: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('saves the fetched rates in the database with the rate date', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(apiBody),
    });
    const { service, model } = build(null, null);
    const result = await service.convertTotals({ EGP: 3 }, 'EUR');
    expect(result.rateDate).toBe(today);
    expect(model.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'the request fails',
      () => fetchMock.mockRejectedValue(new Error('network down')),
    ],
    [
      'the API answers 500',
      () => fetchMock.mockResolvedValue({ ok: false, status: 500 }),
    ],
  ])(
    'uses the last cached rates, marked stale, when %s',
    async (_name, arrange) => {
      arrange();
      const old = {
        rateDate: '2020-01-01',
        fetchedDate: '2020-01-01',
        rates: new Map([
          ['USD', 1],
          ['EGP', 4],
        ]),
      };
      const { service } = build(null, old);
      const result = await service.convertTotals({ EGP: 8 }, 'USD');
      // 8 EGP at the OLD rate 4 = 2 USD (the API rate would give 2.67).
      expect(result.totals).toEqual({ USD: 2 });
      expect(result.rateDate).toBe('2020-01-01');
      expect(result.stale).toBe(true);
    },
  );

  it('answers 503 when the API is down and no rates were ever cached', async () => {
    // not in source (Q0): ITN-18 does not say what happens with no cache at all.
    fetchMock.mockRejectedValue(new Error('network down'));
    const { service } = build(null, null);
    const call = service.convertTotals({ EGP: 1 }, 'USD');
    await expect(call).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(call).rejects.toThrow(
      'Exchange rates are unavailable and no cached rates exist.',
    );
  });
});
