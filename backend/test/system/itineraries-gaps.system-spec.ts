// System tests: itinerary gaps found by the test audit (Phase 6, branch 15). Expected results
// come from the Excel sheet "Mandatory" / "Bonus" (rows in brackets) and the project description
// sections 6.5 and 8.8. Where the sources are silent the case says "not in source (Q0)".
import { Account, PNG, TestApp, day, unique } from '../support/harness';
import {
  addRoom,
  adult,
  airlineWithModerator,
  bookableFlight,
  hotelWithModerator,
  payAndConfirm,
} from '../support/scenarios';

describe('Itineraries: audit gaps', () => {
  const t = new TestApp();
  let user: Account;
  let other: Account;
  beforeAll(async () => {
    await t.start();
    user = await t.user('Gap Owner');
    other = await t.user('Gap Stranger');
  });
  afterAll(() => t.stop());

  const create = async (
    account: Account,
    overrides: Record<string, unknown> = {},
  ) => {
    const res = await account.client.post('/api/itineraries', {
      title: `Gap ${unique('g')}`,
      countryCodes: ['EG'],
      startDate: day(30),
      ...overrides,
    });
    if (res.status !== 201) throw new Error(res.text);
    return res.body as { id: string; [key: string]: any };
  };
  const addDay = async (account: Account, id: string, cityId: string) => {
    const res = await account.client.post(`/api/itineraries/${id}/days`, {
      cityId,
    });
    if (res.status !== 201) throw new Error(res.text);
    return res.body as { id: string; number: number; date: string };
  };
  const addBudget = async (
    account: Account,
    id: string,
    dayId: string,
    amount: number,
  ) => {
    const res = await account.client.post(
      `/api/itineraries/${id}/days/${dayId}/budgets`,
      { category: 'food', amount, currency: 'USD' },
    );
    if (res.status !== 201) throw new Error(res.text);
    return res.body as { id: string };
  };
  const summary = (account: Account, id: string, currency = 'USD') =>
    account.client.get(`/api/itineraries/${id}/budget-summary`, {
      query: { currency },
    });
  const NO_ID = '665f1c2a9b1e8a00123400ff';

  describe('ITN-08 reorder (Mandatory row 63)', () => {
    // source: ITN-08 row 63 "days renumbered and dates and groupings recalculated" + description
    // 6.5 "Adding, deleting, or reordering days must update day numbering, dates, city grouping,
    // and budget calculations consistently."
    it('the budget of a day, with its activity cost and transport cost, follows the day to its new position', async () => {
      const trip = await create(user);
      const d1 = await addDay(user, trip.id, 'cairo');
      const d2 = await addDay(user, trip.id, 'dubai');
      const d3 = await addDay(user, trip.id, 'cairo');
      await addBudget(user, trip.id, d1.id, 10);
      await addBudget(user, trip.id, d2.id, 20);
      await addBudget(user, trip.id, d3.id, 30);
      await user.client.post(
        `/api/itineraries/${trip.id}/days/${d1.id}/activities`,
        { name: 'Pyramids', description: 'Giza', cost: 5, currency: 'USD' },
      );
      expect(
        (
          await user.client.post(
            `/api/itineraries/${trip.id}/transport-costs`,
            {
              dayId: d1.id,
              mode: 'flight',
              fromCityId: 'cairo',
              toCityId: 'dubai',
              amount: 7,
              currency: 'USD',
            },
          )
        ).status,
      ).toBe(201);
      const rows = (body: any) =>
        (body.totalsByDay as any[]).map((d) => [
          d.dayId,
          d.dayNumber,
          d.date,
          d.totals,
        ]);
      expect(rows((await summary(user, trip.id)).body)).toEqual([
        [d1.id, 1, day(30), { USD: 22 }],
        [d2.id, 2, day(31), { USD: 20 }],
        [d3.id, 3, day(32), { USD: 30 }],
      ]);

      const moved = await user.client.patch(
        `/api/itineraries/${trip.id}/days/reorder`,
        { dayId: d1.id, position: 3 },
      );
      expect(moved.status).toBe(200);
      const after = (await summary(user, trip.id)).body;
      expect(rows(after)).toEqual([
        [d2.id, 1, day(30), { USD: 20 }],
        [d3.id, 2, day(31), { USD: 30 }],
        [d1.id, 3, day(32), { USD: 22 }],
      ]);
      // The category totals and the grand total do not change by moving a day.
      expect(after.grandTotal).toEqual({ USD: 72 });
      expect(after.intercityTransport).toEqual({ USD: 7 });
    });

    // source: ITN-08 row 63 scenario 6 "Another user cannot reorder"; the status code is not in
    // source (Q0: 404 like every other itinerary of another user).
    it('another user cannot reorder the days (not in source (Q0): 404); the order stays', async () => {
      const trip = await create(user);
      const d1 = await addDay(user, trip.id, 'cairo');
      const d2 = await addDay(user, trip.id, 'dubai');
      const res = await other.client.patch(
        `/api/itineraries/${trip.id}/days/reorder`,
        { dayId: d2.id, position: 1 },
      );
      expect(res.status).toBe(404);
      const full = (await user.client.get(`/api/itineraries/${trip.id}`)).body;
      expect((full.days as any[]).map((d) => [d.id, d.number])).toEqual([
        [d1.id, 1],
        [d2.id, 2],
      ]);
    });
  });

  describe('ITN-01 edit validations (Mandatory row 59)', () => {
    // source: ITN-01 row 59 "edit its title, countries and start date" with the same rules as
    // create: "required title (max 100 characters)", a start date.
    it.each([
      ['an empty title', { title: '' }],
      ['a title of 101 characters', { title: 'x'.repeat(101) }],
      ['a start date that is not a date', { startDate: 'soon' }],
      ['a start date with a time', { startDate: `${day(30)}T10:00:00Z` }],
      ['no countries', { countryCodes: [] }],
    ])('rejects %s on edit and changes nothing', async (_case, body) => {
      const trip = await create(user, { title: 'Before' });
      const res = await user.client.patch(`/api/itineraries/${trip.id}`, body);
      expect(res.status).toBe(400);
      const full = (await user.client.get(`/api/itineraries/${trip.id}`)).body;
      expect(full).toMatchObject({
        title: 'Before',
        countryCodes: ['EG'],
        startDate: day(30),
      });
    });

    it('accepts a title of exactly 100 characters on edit', async () => {
      const trip = await create(user);
      const title = 'y'.repeat(100);
      const res = await user.client.patch(`/api/itineraries/${trip.id}`, {
        title,
      });
      expect(res.status).toBe(200);
      expect(res.body.title).toBe(title);
    });
  });

  describe('ownership on the write routes (ITN-05, ITN-10, ITN-14, ITN-16; description 8.8 "Private itinerary endpoints must enforce ownership checks")', () => {
    // The status code is not in source (Q0): 404, like the existing ownership cases.
    it('another user gets 404 and changes nothing: PATCH day, POST activity, POST/DELETE budget, POST/PATCH transport', async () => {
      const trip = await create(user);
      const d1 = await addDay(user, trip.id, 'cairo');
      const d2 = await addDay(user, trip.id, 'dubai');
      const entry = await addBudget(user, trip.id, d1.id, 10);
      const transport = await user.client.post(
        `/api/itineraries/${trip.id}/transport-costs`,
        {
          dayId: d2.id,
          mode: 'flight',
          fromCityId: 'cairo',
          toCityId: 'dubai',
          amount: 100,
          currency: 'USD',
        },
      );
      expect(transport.status).toBe(201);
      const before = (await user.client.get(`/api/itineraries/${trip.id}`))
        .body;

      const results = {
        patchDay: await other.client.patch(
          `/api/itineraries/${trip.id}/days/${d1.id}`,
          { cityId: 'dubai', notes: 'hijacked' },
        ),
        postActivity: await other.client.post(
          `/api/itineraries/${trip.id}/days/${d1.id}/activities`,
          { name: 'Intruder', description: 'x' },
        ),
        postBudget: await other.client.post(
          `/api/itineraries/${trip.id}/days/${d1.id}/budgets`,
          { category: 'food', amount: 999, currency: 'USD' },
        ),
        deleteBudget: await other.client.delete(`/api/budgets/${entry.id}`),
        postTransport: await other.client.post(
          `/api/itineraries/${trip.id}/transport-costs`,
          {
            dayId: d1.id,
            mode: 'train',
            fromCityId: 'cairo',
            toCityId: 'dubai',
            amount: 1,
            currency: 'USD',
          },
        ),
        patchTransport: await other.client.patch(
          `/api/transport-costs/${transport.body.id}`,
          { amount: 1 },
        ),
      };
      expect(
        Object.fromEntries(
          Object.entries(results).map(([name, res]) => [name, res.status]),
        ),
      ).toEqual({
        patchDay: 404,
        postActivity: 404,
        postBudget: 404,
        deleteBudget: 404,
        postTransport: 404,
        patchTransport: 404,
      });
      const after = (await user.client.get(`/api/itineraries/${trip.id}`)).body;
      expect(after).toEqual(before);
      const totals = (await summary(user, trip.id)).body;
      expect(totals.grandTotal).toEqual({ USD: 110 });
    });
  });

  describe('ITN-25 rooms (Mandatory row 72), GEN-05 public search paging (row 89)', () => {
    // source: ITN-25 row 72 "a guest count and number of rooms they enter, reusing hotel search
    // (HTL-11)": a hotel is found only when it has that many free rooms that hold the guests.
    it('the number of rooms the user enters is used: 2 guests in 2 rooms need two free rooms', async () => {
      const oneRoom = await hotelWithModerator(t, {
        cityId: 'london',
        countryCode: 'GB',
      });
      await addRoom(oneRoom, {
        maxOccupancy: 2,
        availableFrom: 100,
        availableTo: 103,
      });
      const twoRooms = await hotelWithModerator(t, {
        cityId: 'london',
        countryCode: 'GB',
      });
      for (let i = 0; i < 2; i++) {
        await addRoom(twoRooms, {
          maxOccupancy: 1,
          beds: 1,
          availableFrom: 100,
          availableTo: 103,
        });
      }
      const trip = await create(user, {
        startDate: day(100),
        countryCodes: ['GB'],
      });
      const l1 = await addDay(user, trip.id, 'london');
      await addDay(user, trip.id, 'london');
      const ids = async (query: Record<string, unknown>) => {
        const res = await user.client.get(
          `/api/itineraries/${trip.id}/hotels`,
          {
            query: { dayId: l1.id, ...query },
          },
        );
        expect(res.status).toBe(200);
        return (res.body.items as any[]).map((h) => h.id);
      };
      const oneRoomSearch = await ids({ guests: 2, rooms: 1 });
      expect(oneRoomSearch).toContain(oneRoom.hotelId);
      expect(oneRoomSearch).not.toContain(twoRooms.hotelId);
      const twoRoomSearch = await ids({ guests: 2, rooms: 2 });
      expect(twoRoomSearch).toContain(twoRooms.hotelId);
      expect(twoRoomSearch).not.toContain(oneRoom.hotelId);
    });

    // source: GEN-05 row 89 "paginate every list longer than 10 rows (page size 10)"; ITN-21
    // row 71 shared search.
    it('the public search shows 10 itineraries per page', async () => {
      const word = unique('paging');
      for (let i = 0; i < 11; i++) {
        const trip = await create(user, { title: `${word} ${i}` });
        await addDay(user, trip.id, 'cairo');
        expect(
          (
            await user.client.patch(`/api/itineraries/${trip.id}`, {
              visibility: 'public',
            })
          ).status,
        ).toBe(200);
      }
      const first = await t
        .guest()
        .get('/api/itineraries/public/search', { query: { keyword: word } });
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        page: 1,
        pageSize: 10,
        total: 11,
        totalPages: 2,
      });
      expect(first.body.items).toHaveLength(10);
      const second = await t.guest().get('/api/itineraries/public/search', {
        query: { keyword: word, page: 2 },
      });
      expect(second.body).toMatchObject({ page: 2, pageSize: 10, total: 11 });
      expect(second.body.items).toHaveLength(1);
      const seen = [...first.body.items, ...second.body.items].map(
        (i: any) => i.id,
      );
      expect(new Set(seen).size).toBe(11);
    });
  });

  describe('ITN-27 link bookings (Bonus row 8), ITN-18 booking prices (Mandatory row 69), ITN-28 PDF (Bonus row 9)', () => {
    const currency = process.env.PLATFORM_CURRENCY as string;
    let trip: { id: string };
    let tripDay: { id: string };
    let flightId: string;
    let hotelBooking: { id: string; totalAmount: number };
    let flightBooking: { id: string; totalAmount: number };

    beforeAll(async () => {
      trip = await create(user, {
        title: 'Linked gaps',
        countryCodes: ['AE'],
        startDate: day(60),
      });
      tripDay = await addDay(user, trip.id, 'dubai');
      await addBudget(user, trip.id, tripDay.id, 50);
      const airline = await airlineWithModerator(t);
      const flight = await bookableFlight(
        airline,
        { inDays: 60 },
        { price: 12345 },
      );
      flightId = flight.id;
      const held = await user.client.post('/api/flight-bookings/hold', {
        segments: [{ flightId, cabinClass: 'economy' }],
        passengers: [adult()],
      });
      flightBooking = (
        await payAndConfirm(t, user.client, 'flight', held.body.id as string)
      ).booking;
      const hotel = await hotelWithModerator(t);
      const room = await addRoom(hotel, { pricePerNight: 10000 });
      const reserved = await user.client.post('/api/hotel-bookings', {
        hotelId: hotel.hotelId,
        checkIn: day(60),
        checkOut: day(61),
        rooms: [{ roomId: room.id, adults: 1 }],
      });
      expect(reserved.status).toBe(201);
      hotelBooking = (
        await payAndConfirm(t, user.client, 'hotel', reserved.body.id as string)
      ).booking;
    });

    const link = (
      account: Account,
      body: Record<string, unknown>,
      itineraryId = trip.id,
    ) => account.client.post(`/api/itineraries/${itineraryId}/bookings`, body);

    // source: ITN-27 Bonus row 8 "booked flights and hotels to be linked to itinerary days,
    // feeding the budget". Not in source (Q0): the response fields and that the amount is the
    // booking total in the platform currency.
    it('ITN-27: the owner links a Confirmed hotel reservation to a day; it feeds the budget', async () => {
      const linked = await link(user, {
        bookingType: 'hotel',
        bookingId: hotelBooking.id,
        dayId: tripDay.id,
      });
      expect(linked.status).toBe(201);
      expect(linked.body).toMatchObject({
        bookingType: 'hotel',
        bookingId: hotelBooking.id,
        dayId: tripDay.id,
        amount: hotelBooking.totalAmount / 100,
        currency,
        status: 'confirmed',
      });
      expect(hotelBooking.totalAmount).toBeGreaterThan(0);
      const budget = (await summary(user, trip.id)).body;
      expect(budget.linkedBookings.items).toEqual([
        expect.objectContaining({ bookingId: hotelBooking.id }),
      ]);
      expect(budget.grandTotal).toEqual({ USD: 50 });
      expect(budget.linkedBookings.total).toEqual({
        [currency]: hotelBooking.totalAmount / 100,
      });
      expect(budget.grandTotalWithBookings).toEqual({
        [currency]: 50 + hotelBooking.totalAmount / 100,
      });
      // The link is removed again, so the next cases see the itinerary without links.
      expect(
        (
          await user.client.delete(
            `/api/itineraries/${trip.id}/bookings/${linked.body.id}`,
          )
        ).status,
      ).toBe(204);
    });

    // source: ITN-27 scenario 4 "Another user's booking -> denied"; status not in source (Q0).
    it("ITN-27: another user's flight booking or hotel reservation cannot be linked (not in source (Q0): 404)", async () => {
      const stranger = await t.user('Link Stranger');
      const strangerTrip = await create(stranger, {
        countryCodes: ['AE'],
        startDate: day(60),
      });
      const strangerDay = await addDay(stranger, strangerTrip.id, 'dubai');
      for (const [bookingType, booking] of [
        ['flight', flightBooking],
        ['hotel', hotelBooking],
      ] as const) {
        const res = await link(
          stranger,
          { bookingType, bookingId: booking.id, dayId: strangerDay.id },
          strangerTrip.id,
        );
        expect([bookingType, res.status]).toEqual([bookingType, 404]);
      }
      const owner = (await summary(user, trip.id)).body;
      expect(owner.linkedBookings.items).toEqual([]);
    });

    // source: ITN-27 scenario 6 "Non-existent day / booking" = UNSPECIFIED in the source;
    // not in source (Q0): 404 like every other unknown id.
    it('ITN-27: an unknown day or an unknown booking is not found (not in source (Q0): 404)', async () => {
      const unknownDay = await link(user, {
        bookingType: 'flight',
        bookingId: flightBooking.id,
        dayId: NO_ID,
      });
      const unknownBooking = await link(user, {
        bookingType: 'hotel',
        bookingId: NO_ID,
        dayId: tripDay.id,
      });
      expect([unknownDay.status, unknownBooking.status]).toEqual([404, 404]);
      expect((await summary(user, trip.id)).body.linkedBookings.items).toEqual(
        [],
      );
    });

    // source: ITN-18 Mandatory row 69 "Booking prices are not converted (PAY-04)": the linked
    // booking stays in the platform currency while the budget is shown in another currency.
    it('ITN-18: linked booking prices are not converted when the budget is shown in another currency', async () => {
      const before = (await summary(user, trip.id, 'EGP')).body;
      expect(before.convertedTotal.currency).toBe('EGP');
      expect(
        (
          await link(user, {
            bookingType: 'flight',
            bookingId: flightBooking.id,
            dayId: tripDay.id,
          })
        ).status,
      ).toBe(201);
      const after = (await summary(user, trip.id, 'EGP')).body;
      const price = flightBooking.totalAmount / 100;
      expect(price).toBe(123.45);
      expect(after.linkedBookings.total).toEqual({ [currency]: price });
      expect(after.linkedBookings.items).toEqual([
        expect.objectContaining({ amount: price, currency }),
      ]);
      expect(after.grandTotalWithBookings).toEqual({
        [currency]: 50 + price,
      });
      // The converted budget (budget entries only) is the same with and without the booking.
      expect(Object.keys(after.convertedTotal.grandTotal)).toEqual(['EGP']);
      expect(after.convertedTotal).toEqual(before.convertedTotal);
    });

    // source: description 6.5 "API credentials, if required, must be stored securely and must
    // not be exposed to the frontend."
    it('ITN-18: no secret of the server is in the budget responses', async () => {
      const secrets = [
        process.env.FXRATES_API_KEY,
        process.env.STRIPE_SECRET_KEY,
        process.env.JWT_SECRET,
      ].filter((value): value is string => Boolean(value));
      expect(secrets.length).toBeGreaterThan(0);
      await publish(user, trip.id);
      const responses = [
        await summary(user, trip.id, 'EGP'),
        await t.guest().get(`/api/itineraries/public/${trip.id}`, {
          query: { currency: 'EGP' },
        }),
      ];
      for (const res of responses) {
        expect(res.status).toBe(200);
        for (const secret of secrets) expect(res.text).not.toContain(secret);
        expect(res.text).not.toMatch(/api[_-]?key|secret|token|password/i);
      }
    });

    // source: ITN-28 Bonus row 9 scenario 3 "Non-existent itinerary" = UNSPECIFIED; not in
    // source (Q0): 404.
    it('ITN-28: the PDF of an unknown itinerary is not found (not in source (Q0): 404)', async () => {
      expect(
        (await user.client.get(`/api/itineraries/${NO_ID}/pdf`)).status,
      ).toBe(404);
    });
  });

  // source: ITN-12 Mandatory row 66 scenario 6 "Unknown image id on remove" = UNSPECIFIED; not in
  // source (Q0): 404, and the existing images stay.
  describe('ITN-12 remove an unknown image (Mandatory row 66)', () => {
    it('an unknown image id is not found (not in source (Q0): 404) and the activity keeps its image', async () => {
      const trip = await create(user);
      const d = await addDay(user, trip.id, 'cairo');
      const activity = (
        await user.client.post(
          `/api/itineraries/${trip.id}/days/${d.id}/activities`,
          { name: 'Photos', description: 'x' },
        )
      ).body;
      const uploaded = await user.client.post(
        `/api/activities/${activity.id}/images`,
        undefined,
        {
          files: [
            {
              field: 'image',
              content: PNG,
              filename: 'a.png',
              contentType: 'image/png',
            },
          ],
        },
      );
      expect(uploaded.status).toBe(201);
      expect(
        (
          await user.client.delete(
            `/api/activities/${activity.id}/images/${NO_ID}`,
          )
        ).status,
      ).toBe(404);
      const full = (await user.client.get(`/api/itineraries/${trip.id}`)).body;
      expect(full.days[0].activities[0].images).toHaveLength(1);
    });
  });

  const publish = (account: Account, id: string) =>
    account.client.patch(`/api/itineraries/${id}`, { visibility: 'public' });
});
