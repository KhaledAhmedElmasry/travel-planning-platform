// System tests: hotels, rooms, availability, search, reservations, cancellation and reviews.
// Payments and refunds run against Stripe test mode with real webhooks.
// Expected results come from the Excel sheet "Mandatory" (row in brackets) and the project
// description sections 6.3, 8.5 and 8.6.
import { HotelBookingLifecycleService } from '../../src/hotel-bookings/hotel-booking-lifecycle.service';
import { Account, JPG, PNG, TestApp, day, unique } from '../support/harness';
import {
  HotelSetup,
  acceptPolicies,
  addRoom,
  bookingDetails,
  hotelWithModerator,
  notifications,
  payAndConfirm,
} from '../support/scenarios';

describe('Hotels, reservations and reviews', () => {
  const t = new TestApp();
  let user: Account;
  beforeAll(async () => {
    await t.start();
    user = await t.user('Hotel Guest');
  });
  afterAll(() => t.stop());

  const search = (query: Record<string, string | number | undefined>) =>
    t.guest().get('/api/hotels/search', { query });
  const ids = (res: { body: { items: { id: string }[] } }) =>
    res.body.items.map((h) => h.id);
  const book = (
    account: Account,
    hotelId: string,
    checkIn: number,
    checkOut: number,
    rooms: { roomId: string; adults: number; childrenAges?: number[] }[],
  ) =>
    account.client.post('/api/hotel-bookings', {
      hotelId,
      checkIn: day(checkIn),
      checkOut: day(checkOut),
      rooms,
    });
  const photo = (content: Buffer, filename: string, contentType: string) => ({
    field: 'photos',
    content,
    filename,
    contentType,
  });

  describe('HTL-01 hotel profile (Mandatory row 36), GEN-08 photos', () => {
    // source: GEN-08 (Mandatory row 92) uploads outside the limits are rejected. A photo over the
    // 20 MB upload cap is cut off by multer with 413 before the 5 MB check (status: not in source,
    // Q0, the same as post and activity images); Swagger did not list it (F-hotels-2).
    it('GEN-08: a photo over the 20 MB upload cap answers the documented 413 on create and edit', async () => {
      const huge = photo(
        Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024)]),
        'huge.png',
        'image/png',
      );
      const created = await (
        await t.admin()
      ).post('/api/hotels', undefined, {
        fields: {
          name: `Hotel ${unique('h')}`,
          address: '1 Nile Street',
          cityId: 'cairo',
          countryCode: 'EG',
          description: 'A hotel for the system tests.',
          starRating: '4',
        },
        files: [huge],
      });
      expect(created.status).toBe(413);
      expect(created.body).toMatchObject({
        statusCode: 413,
        error: 'PAYLOAD_TOO_LARGE',
      });
      const hotel = await hotelWithModerator(t);
      const edited = await hotel.moderator.client.patch(
        `/api/hotels/${hotel.hotelId}`,
        undefined,
        { files: [huge] },
      );
      expect(edited.status).toBe(413);
      expect(edited.body).toMatchObject({
        statusCode: 413,
        error: 'PAYLOAD_TOO_LARGE',
      });
    });

    it('an admin creates a hotel with name, address, city and country, description, photos, star class, amenities', async () => {
      const admin = await t.admin();
      const res = await admin.post('/api/hotels', undefined, {
        fields: {
          name: 'Nile View',
          address: '5 Corniche',
          cityId: 'cairo',
          countryCode: 'EG',
          description: 'By the river.',
          starRating: '5',
          amenities: ['pool', 'wifi'],
        },
        files: [
          photo(PNG, 'a.png', 'image/png'),
          photo(JPG, 'b.jpg', 'image/jpeg'),
        ],
      });
      expect(res.status).toBe(201);
      const shown = await t.guest().get(`/api/hotels/${res.body.id}`);
      expect(shown.status).toBe(200);
      expect(shown.body).toMatchObject({
        name: 'Nile View',
        address: '5 Corniche',
        cityId: 'cairo',
        countryCode: 'EG',
        description: 'By the river.',
        starRating: 5,
        amenities: ['pool', 'wifi'],
      });
      expect(shown.body.photos).toHaveLength(2);
      const file = await t.guest().get(shown.body.photos[0].url as string);
      expect(file.status).toBe(200);
      expect(file.buffer.equals(PNG)).toBe(true);
    });

    it('rejects a city that is not in the given country and unknown reference data (GEN-12)', async () => {
      const admin = await t.admin();
      const fields = {
        name: 'X',
        address: 'Y',
        description: 'Z',
        starRating: '3',
      };
      expect(
        (
          await admin.post('/api/hotels', undefined, {
            fields: { ...fields, cityId: 'cairo', countryCode: 'FR' },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await admin.post('/api/hotels', undefined, {
            fields: { ...fields, cityId: 'atlantis', countryCode: 'EG' },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await admin.post('/api/hotels', undefined, {
            fields: {
              ...fields,
              cityId: 'cairo',
              countryCode: 'EG',
              starRating: '6',
            },
          })
        ).status,
      ).toBe(400);
    });

    it('only an admin creates hotels; only the own moderator edits the profile', async () => {
      const hotel = await hotelWithModerator(t);
      const other = await hotelWithModerator(t);
      const fields = {
        name: 'Mine',
        address: 'A',
        cityId: 'cairo',
        countryCode: 'EG',
        description: 'D',
        starRating: '3',
      };
      expect(
        (
          await hotel.moderator.client.post('/api/hotels', undefined, {
            fields,
          })
        ).status,
      ).toBe(403);
      expect(
        (await t.guest().post('/api/hotels', undefined, { fields })).status,
      ).toBe(401);

      const edited = await hotel.moderator.client.patch(
        `/api/hotels/${hotel.hotelId}`,
        undefined,
        {
          fields: {
            name: 'Renamed Hotel',
            description: 'New text',
            starRating: '2',
            amenities: ['spa'],
          },
        },
      );
      expect(edited.status).toBe(200);
      expect(
        (await t.guest().get(`/api/hotels/${hotel.hotelId}`)).body,
      ).toMatchObject({
        name: 'Renamed Hotel',
        description: 'New text',
        starRating: 2,
        amenities: ['spa'],
      });
      expect(
        (
          await other.moderator.client.patch(
            `/api/hotels/${hotel.hotelId}`,
            undefined,
            { fields: { name: 'Taken' } },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await (
            await t.admin()
          ).patch(`/api/hotels/${hotel.hotelId}`, undefined, {
            fields: { name: 'Admin' },
          })
        ).status,
      ).toBe(403);
    });

    it('GEN-08: at most 5 photos per hotel, JPG or PNG, up to 5 MB each', async () => {
      const hotel = await hotelWithModerator(t);
      const upload = (files: ReturnType<typeof photo>[]) =>
        hotel.moderator.client.patch(
          `/api/hotels/${hotel.hotelId}`,
          undefined,
          { files },
        );
      expect(
        (await upload([photo(Buffer.from('GIF89a'), 'x.gif', 'image/gif')]))
          .status,
      ).toBe(400);
      const tooBig = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024 + 1)]);
      expect(
        (await upload([photo(tooBig, 'big.png', 'image/png')])).status,
      ).toBe(400);
      const five = [1, 2, 3, 4, 5].map((n) =>
        photo(PNG, `${n}.png`, 'image/png'),
      );
      expect((await upload(five)).status).toBe(200);
      expect((await upload([photo(PNG, '6.png', 'image/png')])).status).toBe(
        400,
      );
      expect(
        (await t.guest().get(`/api/hotels/${hotel.hotelId}`)).body.photos,
      ).toHaveLength(5);
    });
  });

  describe('HTL-03 rooms (Mandatory row 38)', () => {
    it('adds a room with a number unique within the hotel, type, beds, occupancy >= 1 and price > 0', async () => {
      const hotel = await hotelWithModerator(t);
      const other = await hotelWithModerator(t);
      const body = {
        roomNumber: '101',
        type: 'Twin',
        beds: 2,
        maxOccupancy: 3,
        pricePerNight: 8000,
      };
      const res = await hotel.moderator.client.post(
        `/api/hotels/${hotel.hotelId}/rooms`,
        body,
      );
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        ...body,
        hotelId: hotel.hotelId,
        currency: 'USD',
      });
      expect(
        (
          await hotel.moderator.client.post(
            `/api/hotels/${hotel.hotelId}/rooms`,
            body,
          )
        ).status,
      ).toBe(409);
      // The same number in another hotel is fine.
      expect(
        (
          await other.moderator.client.post(
            `/api/hotels/${other.hotelId}/rooms`,
            body,
          )
        ).status,
      ).toBe(201);
      for (const broken of [
        { maxOccupancy: 0 },
        { pricePerNight: 0 },
        { beds: 0 },
        { roomNumber: '' },
        { type: '' },
      ]) {
        const bad = await hotel.moderator.client.post(
          `/api/hotels/${hotel.hotelId}/rooms`,
          { ...body, roomNumber: '102', ...broken },
        );
        expect(bad.status).toBe(400);
      }
      expect(
        (
          await other.moderator.client.post(
            `/api/hotels/${hotel.hotelId}/rooms`,
            { ...body, roomNumber: '103' },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await user.client.post(`/api/hotels/${hotel.hotelId}/rooms`, {
            ...body,
            roomNumber: '104',
          })
        ).status,
      ).toBe(403);
    });
  });

  describe('HTL-04 bookable ranges (Mandatory row 39), HTL-08 calendar (row 42)', () => {
    it('bookable date ranges of a room cannot overlap', async () => {
      const hotel = await hotelWithModerator(t);
      const room = await addRoom(hotel, { noAvailability: true });
      const add = (from: number, to: number) =>
        hotel.moderator.client.post(
          `/api/hotels/${hotel.hotelId}/rooms/${room.id}/availability`,
          { from: day(from), to: day(to) },
        );
      expect((await add(10, 20)).status).toBe(201);
      expect((await add(20, 25)).status).toBe(409);
      expect((await add(5, 10)).status).toBe(409);
      expect((await add(12, 14)).status).toBe(409);
      expect((await add(1, 30)).status).toBe(409);
      const next = await add(21, 30);
      expect(next.status).toBe(201);
      expect(next.body.availableRanges).toEqual([
        { from: day(10), to: day(20) },
        { from: day(21), to: day(30) },
      ]);
      expect((await add(40, 39)).status).toBe(400);
    });

    it('shows each room as Available, Booked (with the reservation reference) or Blocked', async () => {
      const hotel = await hotelWithModerator(t);
      const room = await addRoom(hotel, {
        roomNumber: 'A1',
        availableFrom: 10,
        availableTo: 16,
      });
      const block = await hotel.moderator.client.patch(
        `/api/hotels/${hotel.hotelId}/rooms/${room.id}/availability`,
        { action: 'block', from: day(15), to: day(16) },
      );
      expect(block.status).toBe(200);
      const booking = (
        await book(user, hotel.hotelId, 11, 13, [
          { roomId: room.id, adults: 1 },
        ])
      ).body;
      const confirmed = (
        await payAndConfirm(t, user.client, 'hotel', booking.id as string)
      ).booking;

      const res = await hotel.moderator.client.get(
        `/api/hotels/${hotel.hotelId}/availability`,
        { query: { from: day(10), to: day(16) } },
      );
      expect(res.status).toBe(200);
      const calendar = (res.body.items as any[]).find((r) => r.id === room.id);
      expect(calendar.dates).toEqual([
        { date: day(10), status: 'available', reference: null },
        { date: day(11), status: 'booked', reference: confirmed.reference },
        { date: day(12), status: 'booked', reference: confirmed.reference },
        { date: day(13), status: 'available', reference: null },
        { date: day(14), status: 'available', reference: null },
        { date: day(15), status: 'blocked', reference: null },
        { date: day(16), status: 'blocked', reference: null },
      ]);
      const other = await hotelWithModerator(t);
      expect(
        (
          await other.moderator.client.get(
            `/api/hotels/${hotel.hotelId}/availability`,
            { query: { from: day(10), to: day(16) } },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await user.client.get(`/api/hotels/${hotel.hotelId}/availability`, {
            query: { from: day(10), to: day(16) },
          })
        ).status,
      ).toBe(403);
    });
  });

  describe('HTL-09 times and HTL-10 tiers (Mandatory rows 43-44), HTL-02 details (row 37)', () => {
    it('the moderator sets check-in/check-out times and tiers; the hotel page shows them', async () => {
      const hotel = await hotelWithModerator(t);
      const put = (body: unknown) =>
        hotel.moderator.client.put(
          `/api/hotels/${hotel.hotelId}/policies`,
          body,
        );
      const times = { checkInTime: '15:00', checkOutTime: '11:00' };
      const ok = await put({
        ...times,
        cancellationTiers: [
          { daysBefore: 3, refundPercentage: 50 },
          { daysBefore: 14, refundPercentage: 100 },
        ],
      });
      expect(ok.status).toBe(200);
      const page = await t.guest().get(`/api/hotels/${hotel.hotelId}`);
      expect(page.body).toMatchObject({
        checkInTime: '15:00',
        checkOutTime: '11:00',
        averageRating: 0,
        ratingCount: 0,
      });
      expect(page.body.cancellationTiers).toEqual([
        { daysBefore: 14, refundPercentage: 100 },
        { daysBefore: 3, refundPercentage: 50 },
      ]);
      expect(
        (
          await put({
            ...times,
            cancellationTiers: [
              { daysBefore: 3, refundPercentage: 50 },
              { daysBefore: 3, refundPercentage: 60 },
            ],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await put({
            ...times,
            cancellationTiers: [{ daysBefore: -1, refundPercentage: 50 }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await put({
            ...times,
            cancellationTiers: [{ daysBefore: 1.5, refundPercentage: 50 }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await put({
            ...times,
            cancellationTiers: [{ daysBefore: 1, refundPercentage: 101 }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await put({
            checkInTime: '25:00',
            checkOutTime: '11:00',
            cancellationTiers: [],
          })
        ).status,
      ).toBe(400);
      const other = await hotelWithModerator(t);
      expect(
        (
          await other.moderator.client.put(
            `/api/hotels/${hotel.hotelId}/policies`,
            { ...times, cancellationTiers: [] },
          )
        ).status,
      ).toBe(403);
    });

    // source: HTL-10 (Mandatory row 44) "a refund percentage (0-100%)"; whole numbers only =
    // Khaled decision 2026-12-04 (same rule and message as the airline tiers, FLT-09).
    it('HTL-10: a decimal refund percentage is refused with 400 "refundPercentage must be a whole number"', async () => {
      const hotel = await hotelWithModerator(t);
      const res = await hotel.moderator.client.put(
        `/api/hotels/${hotel.hotelId}/policies`,
        {
          checkInTime: '15:00',
          checkOutTime: '11:00',
          cancellationTiers: [{ daysBefore: 1, refundPercentage: 12.5 }],
        },
      );
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain(
        'refundPercentage must be a whole number',
      );
    });

    // source: HTL-10 + FLT-09 "applied with the same selection rule" (Mandatory rows 44, 24); the
    // 20-tier cap = Khaled decision 6 Dec 2026 ("Cap hotel cancellation tiers at 20, like airlines").
    it('HTL-10: 21 tiers are refused with 400 "tiers must have at most 20 tiers"; 20 tiers are accepted', async () => {
      const hotel = await hotelWithModerator(t);
      const put = (count: number) =>
        hotel.moderator.client.put(`/api/hotels/${hotel.hotelId}/policies`, {
          checkInTime: '15:00',
          checkOutTime: '11:00',
          cancellationTiers: Array.from({ length: count }, (_, i) => ({
            daysBefore: i,
            refundPercentage: 50,
          })),
        });
      const tooMany = await put(21);
      expect(tooMany.status).toBe(400);
      expect(JSON.stringify(tooMany.body)).toContain(
        'tiers must have at most 20 tiers',
      );
      expect((await put(20)).status).toBe(200);
    });

    // source: ACC-11/ACC-13 (another hotel -> 403); one message for the same rule = not in
    // source (Q0, F-hotels-6).
    it("another hotel's moderator gets the same 403 message on the hotel and on its rooms (Q0)", async () => {
      const hotel = await hotelWithModerator(t);
      const other = await hotelWithModerator(t);
      const onHotel = await other.moderator.client.patch(
        `/api/hotels/${hotel.hotelId}`,
        undefined,
        { fields: { name: 'Not mine' } },
      );
      const onRooms = await other.moderator.client.get(
        `/api/hotels/${hotel.hotelId}/rooms`,
      );
      expect([onHotel.status, onRooms.status]).toEqual([403, 403]);
      expect([onHotel.body.message, onRooms.body.message]).toEqual([
        'You can only manage the hotel you are assigned to.',
        'You can only manage the hotel you are assigned to.',
      ]);
    });

    // source: HTL-09 (Mandatory row 43) check-in/check-out times; the 14:00/12:00 default until
    // the moderator sets them is not in source (Q0, F-hotels-3): every response shows the same.
    it('a new hotel shows the same default check-in/check-out times in its create response and on its page (Q0)', async () => {
      const admin = await t.admin();
      const created = await admin.post('/api/hotels', undefined, {
        fields: {
          name: `Hotel ${unique('h')}`,
          address: '1 Nile Street',
          cityId: 'cairo',
          countryCode: 'EG',
          description: 'A hotel for the system tests.',
          starRating: '4',
        },
      });
      expect(created.status).toBe(201);
      const page = await t.guest().get(`/api/hotels/${created.body.id}`);
      expect([created.body.checkInTime, created.body.checkOutTime]).toEqual([
        '14:00',
        '12:00',
      ]);
      expect([page.body.checkInTime, page.body.checkOutTime]).toEqual([
        '14:00',
        '12:00',
      ]);
    });

    it('the hotel page shows the available rooms when dates are provided', async () => {
      const hotel = await hotelWithModerator(t);
      const free = await addRoom(hotel, { pricePerNight: 7000 });
      const notYet = await addRoom(hotel, {
        availableFrom: 60,
        availableTo: 70,
      });
      const without = await t.guest().get(`/api/hotels/${hotel.hotelId}`);
      expect(without.body.availableRooms).toBeUndefined();
      const res = await t.guest().get(`/api/hotels/${hotel.hotelId}`, {
        query: { checkIn: day(20), checkOut: day(23) },
      });
      const rooms = res.body.availableRooms as any[];
      expect(rooms.map((r) => r.id)).toEqual([free.id]);
      expect(rooms.map((r) => r.id)).not.toContain(notYet.id);
      expect(rooms[0]).toMatchObject({
        pricePerNight: 7000,
        nights: 3,
        totalPrice: 21000,
        currency: 'USD',
      });
      expect(
        (await t.guest().get('/api/hotels/000000000000000000000000')).status,
      ).toBe(404);
    });
  });

  describe('HTL-11 search (Mandatory row 45), HTL-12 filters (row 46), HTL-15 rooms (row 47)', () => {
    let small: HotelSetup;
    let large: HotelSetup;
    let off: HotelSetup;
    const stay = { checkIn: day(30), checkOut: day(33) };
    beforeAll(async () => {
      const place = { cityId: 'tokyo', countryCode: 'JP' };
      small = await hotelWithModerator(t, place);
      large = await hotelWithModerator(t, place);
      off = await hotelWithModerator(t, place);
      await addRoom(small, { maxOccupancy: 2, pricePerNight: 5000 });
      await addRoom(large, { maxOccupancy: 2, pricePerNight: 9000 });
      await addRoom(large, { maxOccupancy: 4, pricePerNight: 12000 });
      await addRoom(large, { maxOccupancy: 1, pricePerNight: 3000 });
      await addRoom(off, { maxOccupancy: 4, pricePerNight: 1000 });
      const admin = await t.admin();
      await admin.patch(
        `/api/admin/providers/hotel/${off.hotelId}/deactivate`,
        {},
      );
    });

    it('lists active hotels with enough free rooms whose combined occupancy covers the guests', async () => {
      const two = await search({ city: 'tokyo', ...stay, guests: 2 });
      expect(two.status).toBe(200);
      expect(ids(two)).toEqual(
        expect.arrayContaining([small.hotelId, large.hotelId]),
      );
      // ACC-15: a deactivated hotel is hidden from search.
      expect(ids(two)).not.toContain(off.hotelId);
      // 4 guests in 1 room: only the large hotel has a room for 4.
      const four = await search({ city: 'tokyo', ...stay, guests: 4 });
      expect(ids(four)).toContain(large.hotelId);
      expect(ids(four)).not.toContain(small.hotelId);
      // 6 guests in 2 rooms: 4 + 2 in the large hotel. 7 guests in 2 rooms: nowhere.
      expect(
        ids(await search({ city: 'tokyo', ...stay, guests: 6, rooms: 2 })),
      ).toContain(large.hotelId);
      expect(
        ids(await search({ city: 'tokyo', ...stay, guests: 7, rooms: 2 })),
      ).not.toContain(large.hotelId);
      // 2 rooms: the small hotel has only one.
      expect(
        ids(await search({ city: 'tokyo', ...stay, guests: 2, rooms: 2 })),
      ).not.toContain(small.hotelId);
      // By country.
      expect(ids(await search({ country: 'JP', ...stay, guests: 2 }))).toEqual(
        expect.arrayContaining([small.hotelId, large.hotelId]),
      );
      expect(
        ids(await search({ country: 'FR', ...stay, guests: 2 })),
      ).not.toContain(small.hotelId);
    });

    it('the rooms must be free for the whole stay', async () => {
      const hotel = await hotelWithModerator(t, {
        cityId: 'tokyo',
        countryCode: 'JP',
      });
      await addRoom(hotel, { availableFrom: 30, availableTo: 31 });
      // Nights 30, 31 and 32 are needed; night 32 is not bookable.
      expect(
        ids(await search({ city: 'tokyo', ...stay, guests: 1 })),
      ).not.toContain(hotel.hotelId);
      expect(
        ids(
          await search({
            city: 'tokyo',
            checkIn: day(30),
            checkOut: day(32),
            guests: 1,
          }),
        ),
      ).toContain(hotel.hotelId);
    });

    it('check-out must be after check-in and check-in cannot be in the past', async () => {
      expect(
        (
          await search({
            city: 'tokyo',
            checkIn: day(30),
            checkOut: day(30),
            guests: 1,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await search({
            city: 'tokyo',
            checkIn: day(31),
            checkOut: day(30),
            guests: 1,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await search({
            city: 'tokyo',
            checkIn: day(-1),
            checkOut: day(2),
            guests: 1,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await search({
            city: 'tokyo',
            checkIn: day(0),
            checkOut: day(1),
            guests: 1,
          })
        ).status,
      ).toBe(200);
      expect((await search({ ...stay, guests: 1 })).status).toBe(400);
      expect((await search({ city: 'tokyo', ...stay })).status).toBe(400);
    });

    // PAY-04 (Mandatory row 98): "All flight and hotel prices ... shall use a single platform
    // currency." Q-G19-1 answer (team leader, 4 Dec): the search response itself carries that
    // currency at the top, so the price filter can name it even when nothing matches (GEN-15).
    // The expected value is the PLATFORM_CURRENCY of backend/.env that the app under test reads.
    it('PAY-04, Q-G19-1: the search page carries the platform currency, also when no hotel qualifies', async () => {
      const platform = process.env.PLATFORM_CURRENCY;
      expect(platform).toMatch(/^[A-Z]{3}$/);
      const found = await search({ city: 'tokyo', ...stay, guests: 2 });
      expect(found.status).toBe(200);
      expect(ids(found)).toContain(small.hotelId);
      expect(found.body.currency).toBe(platform);
      // HTL-12 inclusive price range that no room reaches: hotels exist, none qualifies.
      const none = await search({
        city: 'tokyo',
        ...stay,
        guests: 2,
        minPrice: 99999998,
        maxPrice: 99999999,
      });
      expect(none.status).toBe(200);
      expect(none.body.total).toBe(0);
      expect(none.body.currency).toBe(platform);
    });

    it('HTL-12: filters by the inclusive price of the cheapest qualifying room and sorts by it', async () => {
      // For 2 guests in 1 room the cheapest qualifying room: small 5000, large 9000 (the 3000
      // room only takes 1 guest).
      const found = await search({
        city: 'tokyo',
        ...stay,
        guests: 2,
        sortBy: 'price',
      });
      const prices = Object.fromEntries(
        (found.body.items as any[]).map((h) => [h.id, h.pricePerNight]),
      );
      expect(prices[small.hotelId]).toBe(5000);
      expect(prices[large.hotelId]).toBe(9000);
      const order = ids(found).filter((id) =>
        [small.hotelId, large.hotelId].includes(id),
      );
      expect(order).toEqual([small.hotelId, large.hotelId]);
      const desc = ids(
        await search({
          city: 'tokyo',
          ...stay,
          guests: 2,
          sortBy: 'price',
          sortOrder: 'desc',
        }),
      ).filter((id) => [small.hotelId, large.hotelId].includes(id));
      expect(desc).toEqual([large.hotelId, small.hotelId]);
      const inRange = ids(
        await search({
          city: 'tokyo',
          ...stay,
          guests: 2,
          minPrice: 5001,
          maxPrice: 9000,
        }),
      );
      expect(inRange).toContain(large.hotelId);
      expect(inRange).not.toContain(small.hotelId);
      expect(
        ids(
          await search({
            city: 'tokyo',
            ...stay,
            guests: 2,
            minPrice: 5000,
            maxPrice: 5000,
          }),
        ),
      ).toContain(small.hotelId);
      expect(
        (
          await search({
            city: 'tokyo',
            ...stay,
            guests: 2,
            minPrice: 9000,
            maxPrice: 5000,
          })
        ).status,
      ).toBe(400);
      // Unrated hotels are excluded when a rating filter is set.
      const rated = ids(
        await search({ city: 'tokyo', ...stay, guests: 2, minRating: 1 }),
      );
      expect(rated).not.toContain(small.hotelId);
      expect(rated).not.toContain(large.hotelId);
      expect(
        (await search({ city: 'tokyo', ...stay, guests: 2, minRating: 6 }))
          .status,
      ).toBe(400);
      expect(
        (await search({ city: 'tokyo', ...stay, guests: 2, minRating: 0 }))
          .status,
      ).toBe(400);
    });

    it('HTL-12: for several rooms the price is the cheapest room of a set of free rooms that holds all the guests', async () => {
      // source: HTL-12 (Mandatory row 46) + Q27 answer. 6 guests in 2 rooms: in the large hotel only
      // 4 + 2 holds 6, so its 1-guest 3000 room is out and the price is 9000. The pair hotel: 3 + 3,
      // price 8000.
      const pair = await hotelWithModerator(t, {
        cityId: 'tokyo',
        countryCode: 'JP',
      });
      await addRoom(pair, { maxOccupancy: 3, pricePerNight: 8000 });
      await addRoom(pair, { maxOccupancy: 3, pricePerNight: 8500 });
      const query = { city: 'tokyo', ...stay, guests: 6, rooms: 2 };
      const found = await search({ ...query, sortBy: 'price' });
      const prices = Object.fromEntries(
        (found.body.items as any[]).map((h) => [h.id, h.pricePerNight]),
      );
      expect(prices[large.hotelId]).toBe(9000);
      expect(prices[pair.hotelId]).toBe(8000);
      // Sorted by that price.
      expect(
        ids(found).filter((id) => [large.hotelId, pair.hotelId].includes(id)),
      ).toEqual([pair.hotelId, large.hotelId]);
      // Filtered by that price (inclusive).
      const upTo8999 = ids(await search({ ...query, maxPrice: 8999 }));
      expect(upTo8999).toContain(pair.hotelId);
      expect(upTo8999).not.toContain(large.hotelId);
      const exactly9000 = ids(
        await search({ ...query, minPrice: 9000, maxPrice: 9000 }),
      );
      expect(exactly9000).toContain(large.hotelId);
      expect(exactly9000).not.toContain(pair.hotelId);
    });

    it('HTL-15: lists the free rooms with type, beds, occupancy, price per night and total stay price', async () => {
      const res = await t
        .guest()
        .get(`/api/hotels/${large.hotelId}/rooms/available`, { query: stay });
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(3);
      const room = (res.body.items as any[]).find(
        (r) => r.pricePerNight === 12000,
      );
      expect(room).toMatchObject({
        type: 'Double',
        beds: 2,
        maxOccupancy: 4,
        pricePerNight: 12000,
        totalPrice: 36000,
        nights: 3,
      });
      expect(
        (
          await t
            .guest()
            .get(`/api/hotels/${off.hotelId}/rooms/available`, { query: stay })
        ).status,
      ).toBe(404);
      expect(
        (
          await t.guest().get(`/api/hotels/${large.hotelId}/rooms/available`, {
            query: { checkIn: day(33), checkOut: day(30) },
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('HTL-16 reservation (Mandatory row 48), HTL-18 hold (row 50)', () => {
    let hotel: HotelSetup;
    let roomA: { id: string };
    let roomB: { id: string };
    beforeAll(async () => {
      hotel = await hotelWithModerator(t);
      roomA = await addRoom(hotel, { maxOccupancy: 3, pricePerNight: 10000 });
      roomB = await addRoom(hotel, { maxOccupancy: 2, pricePerNight: 6500 });
    });

    it('books several rooms of one hotel for the same dates in one Pending Payment reservation held 10 minutes', async () => {
      const before = Date.now();
      const res = await book(user, hotel.hotelId, 40, 43, [
        { roomId: roomA.id, adults: 2, childrenAges: [5] },
        { roomId: roomB.id, adults: 0, childrenAges: [16, 17] },
      ]);
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('pending_payment');
      // Sum over rooms of nights x that room's price: 3 x 10000 + 3 x 6500.
      expect(res.body.totalAmount).toBe(49500);
      expect(res.body.nights).toBe(3);
      expect(res.body.currency).toBe('USD');
      expect(res.body.guests).toEqual({ adults: 2, children: 3 });
      const heldFor =
        new Date(res.body.holdExpiresAt as string).getTime() - before;
      expect(heldFor).toBeGreaterThan(9.9 * 60_000);
      expect(heldFor).toBeLessThan(10.1 * 60_000);
      // Both rooms are held: neither is offered for overlapping dates.
      const free = await t
        .guest()
        .get(`/api/hotels/${hotel.hotelId}/rooms/available`, {
          query: { checkIn: day(42), checkOut: day(44) },
        });
      expect(free.body.items).toEqual([]);
    });

    it('validates guests: one adult per reservation, ages 0-17, occupancy, each room once, same hotel', async () => {
      const other = await hotelWithModerator(t);
      const foreignRoom = await addRoom(other);
      const cases: [
        string,
        { roomId: string; adults: number; childrenAges?: number[] }[],
      ][] = [
        [
          'no adult in the reservation',
          [{ roomId: roomA.id, adults: 0, childrenAges: [10] }],
        ],
        [
          'a child aged 18',
          [{ roomId: roomA.id, adults: 1, childrenAges: [18] }],
        ],
        [
          'more guests than the maximum occupancy',
          [{ roomId: roomB.id, adults: 2, childrenAges: [3] }],
        ],
        [
          'the same room twice',
          [
            { roomId: roomA.id, adults: 1 },
            { roomId: roomA.id, adults: 1 },
          ],
        ],
        [
          'a room of another hotel',
          [
            { roomId: roomA.id, adults: 1 },
            { roomId: foreignRoom.id, adults: 1 },
          ],
        ],
        ['no rooms', []],
      ];
      for (const [, rooms] of cases) {
        const res = await book(user, hotel.hotelId, 50, 52, rooms);
        expect(res.status).toBe(400);
      }
      expect(
        (
          await book(user, hotel.hotelId, 52, 52, [
            { roomId: roomA.id, adults: 1 },
          ])
        ).status,
      ).toBe(400);
      expect(
        (
          await book(user, hotel.hotelId, -1, 2, [
            { roomId: roomA.id, adults: 1 },
          ])
        ).status,
      ).toBe(400);
      expect((await t.guest().post('/api/hotel-bookings', {})).status).toBe(
        401,
      );
      expect(
        (
          await hotel.moderator.client.post('/api/hotel-bookings', {
            hotelId: hotel.hotelId,
            checkIn: day(50),
            checkOut: day(52),
            rooms: [{ roomId: roomA.id, adults: 1 }],
          })
        ).status,
      ).toBe(403);
    });

    it('if any room overlaps a hold, a Confirmed reservation or a blocked range, nothing is held', async () => {
      const h = await hotelWithModerator(t);
      const one = await addRoom(h);
      const two = await addRoom(h);
      // Room "two" is held by someone else for nights 60-61.
      const other = await t.user();
      expect(
        (await book(other, h.hotelId, 60, 62, [{ roomId: two.id, adults: 1 }]))
          .status,
      ).toBe(201);
      const both = await book(user, h.hotelId, 61, 63, [
        { roomId: one.id, adults: 1 },
        { roomId: two.id, adults: 1 },
      ]);
      expect(both.status).toBe(409);
      // Room "one" was not held by the failed request.
      const alone = await book(user, h.hotelId, 61, 63, [
        { roomId: one.id, adults: 1 },
      ]);
      expect(alone.status).toBe(201);
      // Check-out day = next check-in day is not an overlap.
      expect(
        (await book(user, h.hotelId, 62, 64, [{ roomId: two.id, adults: 1 }]))
          .status,
      ).toBe(201);
      // Blocked range.
      await h.moderator.client.patch(
        `/api/hotels/${h.hotelId}/rooms/${one.id}/availability`,
        { action: 'block', from: day(70), to: day(70) },
      );
      expect(
        (await book(user, h.hotelId, 69, 72, [{ roomId: one.id, adults: 1 }]))
          .status,
      ).toBe(409);
      expect(
        (await book(user, h.hotelId, 71, 72, [{ roomId: one.id, adults: 1 }]))
          .status,
      ).toBe(201);
    });

    it('concurrent requests for the same room and night: exactly one reservation holds it', async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h);
      const users = await Promise.all(
        Array.from({ length: 5 }, () => t.user()),
      );
      const results = await Promise.all(
        users.map((u) =>
          book(u, h.hotelId, 80, 82, [{ roomId: room.id, adults: 1 }]),
        ),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 409, 409, 409, 409]);
      expect(
        await t
          .collection('roomnights')
          .countDocuments({ roomId: t.oid(room.id) }),
      ).toBe(2);
    });

    it('when the hold ends without payment the reservation becomes Expired and the rooms are released', async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h);
      const booking = (
        await book(user, h.hotelId, 85, 87, [{ roomId: room.id, adults: 1 }])
      ).body;
      await t.service(HotelBookingLifecycleService).expireHolds();
      expect(
        (await bookingDetails(user.client, 'hotel', booking.id as string)).body
          .status,
      ).toBe('pending_payment');
      await t
        .collection('hotelbookings')
        .updateOne(
          { _id: t.oid(booking.id as string) },
          { $set: { holdExpiresAt: new Date(Date.now() - 1000) } },
        );
      await t
        .collection('roomnights')
        .updateMany(
          { bookingId: t.oid(booking.id as string) },
          { $set: { expiresAt: new Date(Date.now() - 1000) } },
        );
      await t.service(HotelBookingLifecycleService).expireHolds();
      expect(
        (await bookingDetails(user.client, 'hotel', booking.id as string)).body
          .status,
      ).toBe('expired');
      const free = await t
        .guest()
        .get(`/api/hotels/${h.hotelId}/rooms/available`, {
          query: { checkIn: day(85), checkOut: day(87) },
        });
      expect((free.body.items as any[]).map((r) => r.id)).toEqual([room.id]);
      expect(
        (await acceptPolicies(user.client, 'hotel', booking.id as string))
          .status,
      ).toBe(409);
    });
  });

  describe('HTL-05 edit room (Mandatory row 40), HTL-06 block / deactivate / delete (row 41)', () => {
    it('price changes do not affect existing reservations; availability with reservations cannot be removed', async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h, {
        pricePerNight: 10000,
        availableFrom: 20,
        availableTo: 40,
      });
      const booking = (
        await book(user, h.hotelId, 25, 27, [{ roomId: room.id, adults: 1 }])
      ).body;
      await payAndConfirm(t, user.client, 'hotel', booking.id as string);
      const edit = await h.moderator.client.patch(
        `/api/hotels/${h.hotelId}/rooms/${room.id}`,
        { pricePerNight: 99000, beds: 3, maxOccupancy: 4 },
      );
      expect(edit.status).toBe(200);
      expect(edit.body).toMatchObject({
        pricePerNight: 99000,
        beds: 3,
        maxOccupancy: 4,
      });
      expect(
        (await bookingDetails(user.client, 'hotel', booking.id as string)).body
          .totalAmount,
      ).toBe(20000);

      const change = (action: string, from: number, to: number) =>
        h.moderator.client.patch(
          `/api/hotels/${h.hotelId}/rooms/${room.id}/availability`,
          { action, from: day(from), to: day(to) },
        );
      // Nights 25 and 26 are reserved.
      expect((await change('remove', 24, 26)).status).toBe(409);
      expect((await change('block', 26, 30)).status).toBe(409);
      const removed = await change('remove', 27, 30);
      expect(removed.status).toBe(200);
      expect(removed.body.availableRanges).toEqual([
        { from: day(20), to: day(26) },
        { from: day(31), to: day(40) },
      ]);
      expect((await change('block', 35, 36)).status).toBe(200);
      const free = (checkIn: number, checkOut: number) =>
        t.guest().get(`/api/hotels/${h.hotelId}/rooms/available`, {
          query: { checkIn: day(checkIn), checkOut: day(checkOut) },
        });
      expect((await free(34, 36)).body.items).toEqual([]);
      expect((await change('unblock', 35, 36)).status).toBe(200);
      expect((await free(34, 36)).body.total).toBe(1);

      // Deactivation and deletion are refused while a reservation exists.
      expect(
        (
          await h.moderator.client.patch(
            `/api/hotels/${h.hotelId}/rooms/${room.id}`,
            { active: false },
          )
        ).status,
      ).toBe(409);
      expect(
        (
          await h.moderator.client.delete(
            `/api/hotels/${h.hotelId}/rooms/${room.id}`,
          )
        ).status,
      ).toBe(409);
    });

    it('a Pending Payment reservation also stops blocking, deactivation and deletion', async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h);
      expect(
        (await book(user, h.hotelId, 25, 27, [{ roomId: room.id, adults: 1 }]))
          .status,
      ).toBe(201);
      expect(
        (
          await h.moderator.client.patch(
            `/api/hotels/${h.hotelId}/rooms/${room.id}/availability`,
            { action: 'block', from: day(25), to: day(25) },
          )
        ).status,
      ).toBe(409);
      expect(
        (
          await h.moderator.client.patch(
            `/api/hotels/${h.hotelId}/rooms/${room.id}`,
            { active: false },
          )
        ).status,
      ).toBe(409);
      expect(
        (
          await h.moderator.client.delete(
            `/api/hotels/${h.hotelId}/rooms/${room.id}`,
          )
        ).status,
      ).toBe(409);
    });

    it('deactivated rooms are excluded from search; a room never reserved can be deleted', async () => {
      const h = await hotelWithModerator(t, {
        cityId: 'riyadh',
        countryCode: 'SA',
      });
      const room = await addRoom(h);
      const query = {
        city: 'riyadh',
        checkIn: day(20),
        checkOut: day(22),
        guests: 1,
      };
      expect(ids(await search(query))).toContain(h.hotelId);
      expect(
        (
          await h.moderator.client.patch(
            `/api/hotels/${h.hotelId}/rooms/${room.id}`,
            { active: false },
          )
        ).status,
      ).toBe(200);
      expect(ids(await search(query))).not.toContain(h.hotelId);
      expect(
        (await book(user, h.hotelId, 20, 22, [{ roomId: room.id, adults: 1 }]))
          .status,
      ).toBe(409);
      const other = await hotelWithModerator(t);
      expect(
        (
          await other.moderator.client.delete(
            `/api/hotels/${h.hotelId}/rooms/${room.id}`,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await h.moderator.client.delete(
            `/api/hotels/${h.hotelId}/rooms/${room.id}`,
          )
        ).status,
      ).toBe(204);
      expect(
        await t.collection('rooms').countDocuments({ _id: t.oid(room.id) }),
      ).toBe(0);
    });
  });

  describe('HTL-17 confirmation (row 49), HTL-20 my reservations (row 51), HTL-21 cancel (row 52), HTL-22 (row 53), HTL-23/24 reviews (rows 54-55)', () => {
    let hotel: HotelSetup;
    let guest: Account;
    let rooms: { id: string; roomNumber: string }[];
    beforeAll(async () => {
      hotel = await hotelWithModerator(t, {
        cityId: 'paris',
        countryCode: 'FR',
      });
      await hotel.moderator.client.put(
        `/api/hotels/${hotel.hotelId}/policies`,
        {
          checkInTime: '14:00',
          checkOutTime: '12:00',
          cancellationTiers: [
            { daysBefore: 14, refundPercentage: 100 },
            { daysBefore: 3, refundPercentage: 40 },
          ],
        },
      );
      rooms = [
        await addRoom(hotel, { pricePerNight: 10000 }),
        await addRoom(hotel, { pricePerNight: 5001 }),
        await addRoom(hotel, { pricePerNight: 7000 }),
      ];
      guest = await t.user('Stay Guest');
    });

    it('HTL-22: "from" lists only stays with a night on or after it (a stay checking out exactly on "from" is not listed)', async () => {
      // source: HTL-22 (row 53) reservations list + Khaled decision 6 Dec 2026 (F-B-13): "use
      // checkOut > from, so only stays with a night on or after `from` are listed".
      // A separate guest keeps this booking out of the other tests' "my reservations" lists.
      const windowGuest = await t.user('Window Guest');
      const stay = (
        await book(windowGuest, hotel.hotelId, 50, 52, [
          { roomId: rooms[2].id, adults: 1 },
        ])
      ).body;
      const ids = async (from: number) =>
        (
          (
            await hotel.moderator.client.get(
              `/api/hotels/${hotel.hotelId}/reservations?from=${day(from)}`,
            )
          ).body.items as any[]
        ).map((r) => r.id);
      // Nights are 50 and 51; it checks out on 52.
      expect(await ids(52)).not.toContain(stay.id);
      expect(await ids(51)).toContain(stay.id);
      expect(await ids(50)).toContain(stay.id);
    });

    it('PAY-02 + HTL-17: policies shown, then payment confirms all rooms with a unique reference and a notification', async () => {
      const booking = (
        await book(guest, hotel.hotelId, 20, 22, [
          { roomId: rooms[0].id, adults: 2 },
          { roomId: rooms[1].id, adults: 1 },
        ])
      ).body;
      const policies = await guest.client.get(
        `/api/bookings/hotel/${booking.id}/policies`,
      );
      expect(policies.body.policies).toMatchObject({
        checkInTime: '14:00',
        checkOutTime: '12:00',
      });
      expect(policies.body.policies.cancellationTiers).toEqual([
        { daysBefore: 14, refundPercentage: 100 },
        { daysBefore: 3, refundPercentage: 40 },
      ]);
      const blocked = await guest.client.post('/api/payments', {
        bookingType: 'hotel',
        bookingId: booking.id,
        paymentMethodId: 'pm_card_visa',
      });
      expect(blocked.status).toBe(400);

      const { booking: confirmed, payment } = await payAndConfirm(
        t,
        guest.client,
        'hotel',
        booking.id as string,
      );
      expect(confirmed.reference).toMatch(/^[A-Z0-9]{6,}$/);
      expect(confirmed.totalAmount).toBe(2 * 10000 + 2 * 5001);
      const intent = await t.stripe.paymentIntents.retrieve(
        payment.stripePaymentId as string,
      );
      expect(intent).toMatchObject({
        status: 'succeeded',
        amount: 30002,
        currency: 'usd',
      });
      const nights = await t
        .collection('roomnights')
        .find({ bookingId: t.oid(booking.id as string) })
        .toArray();
      expect(nights).toHaveLength(4);
      expect(nights.every((n) => n.status === 'booked')).toBe(true);
      const note = (await notifications(guest.client)).find((n) =>
        n.message.includes(confirmed.reference as string),
      );
      expect(note).toBeDefined();
      expect(note!.message).toContain(hotel.name);

      // HTL-20: Upcoming, with reference, hotel, rooms, dates, guests, total and status.
      const upcoming = await guest.client.get('/api/hotel-bookings', {
        query: { group: 'upcoming' },
      });
      expect(upcoming.body.items).toHaveLength(1);
      expect(upcoming.body.items[0]).toMatchObject({
        id: booking.id,
        reference: confirmed.reference,
        hotel: { id: hotel.hotelId, name: hotel.name },
        checkIn: day(20),
        checkOut: day(22),
        guests: { adults: 3, children: 0 },
        totalAmount: 30002,
        status: 'confirmed',
      });
      expect(
        (upcoming.body.items[0].rooms as any[]).map((r) => r.roomId).sort(),
      ).toEqual([rooms[0].id, rooms[1].id].sort());
      // ACC-11: nobody else can open it.
      const stranger = await t.user();
      expect(
        (await bookingDetails(stranger.client, 'hotel', booking.id as string))
          .status,
      ).toBe(404);

      // HTL-22: the hotel moderator sees guest, dates and status; other moderators do not.
      const list = await hotel.moderator.client.get(
        `/api/hotels/${hotel.hotelId}/reservations`,
      );
      expect(list.status).toBe(200);
      const row = (list.body.items as any[]).find((r) => r.id === booking.id);
      expect(row).toMatchObject({
        guest: { id: guest.id, name: 'Stay Guest' },
        checkIn: day(20),
        checkOut: day(22),
        status: 'confirmed',
      });
      const other = await hotelWithModerator(t);
      expect(
        (
          await other.moderator.client.get(
            `/api/hotels/${hotel.hotelId}/reservations`,
          )
        ).status,
      ).toBe(403);
      expect(
        (await guest.client.get(`/api/hotels/${hotel.hotelId}/reservations`))
          .status,
      ).toBe(403);

      // HTL-21: 20 days before check-in -> tier 14 -> 100% of the full total; all rooms released.
      const preview = (
        await bookingDetails(guest.client, 'hotel', booking.id as string)
      ).body.cancellation;
      expect(preview).toMatchObject({
        cancellable: true,
        refundPercentage: 100,
        tierDaysBefore: 14,
        refundAmount: 30002,
      });
      const cancelled = await guest.client.post(
        `/api/hotel-bookings/${booking.id}/cancel`,
      );
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.status).toBe('cancelled');
      expect(
        await t
          .collection('roomnights')
          .countDocuments({ bookingId: t.oid(booking.id as string) }),
      ).toBe(0);
      const refund = await t.eventually(async () => {
        const res = await bookingDetails(
          guest.client,
          'hotel',
          booking.id as string,
        );
        return res.body.refund?.status === 'refunded'
          ? res.body.refund
          : undefined;
      }, 'the hotel refund');
      expect(refund).toMatchObject({ amount: 30002, refundPercentage: 100 });
      expect(
        await t.stripe.refunds.retrieve(refund.stripeRefundId as string),
      ).toMatchObject({ amount: 30002, status: 'succeeded' });
      expect(
        (
          await guest.client.get('/api/hotel-bookings', {
            query: { group: 'cancelled' },
          })
        ).body.items.map((b: any) => b.id),
      ).toEqual([booking.id]);
      expect(
        (
          await guest.client.get('/api/hotel-bookings', {
            query: { group: 'upcoming' },
          })
        ).body.items,
      ).toEqual([]);
    });

    it('HTL-21: the refund follows the tiers on the full total; on the check-in date cancellation is blocked', async () => {
      // 5 days before check-in: tier 3 -> 40% of 2 x 7000 = 5600.
      const booking = (
        await book(guest, hotel.hotelId, 5, 7, [
          { roomId: rooms[2].id, adults: 1 },
        ])
      ).body;
      await payAndConfirm(t, guest.client, 'hotel', booking.id as string);
      const preview = (
        await bookingDetails(guest.client, 'hotel', booking.id as string)
      ).body.cancellation;
      expect(preview).toMatchObject({
        refundPercentage: 40,
        tierDaysBefore: 3,
        refundAmount: 5600,
      });
      // The check-in date arrives.
      const today = new Date(`${day(0)}T00:00:00.000Z`);
      await t
        .collection('hotelbookings')
        .updateOne(
          { _id: t.oid(booking.id as string) },
          { $set: { checkIn: today } },
        );
      const late = await guest.client.post(
        `/api/hotel-bookings/${booking.id}/cancel`,
      );
      expect(late.status).toBe(409);
      expect(
        (await bookingDetails(guest.client, 'hotel', booking.id as string)).body
          .status,
      ).toBe('confirmed');
      // One day before check-in: no tier applies -> 0%, no refund.
      await t
        .collection('hotelbookings')
        .updateOne(
          { _id: t.oid(booking.id as string) },
          { $set: { checkIn: new Date(`${day(1)}T00:00:00.000Z`) } },
        );
      const zero = await guest.client.post(
        `/api/hotel-bookings/${booking.id}/cancel`,
      );
      expect(zero.status).toBe(200);
      expect(zero.body.refund).toBeNull();
    });

    it('HTL-23/24: a Confirmed reservation becomes Completed after check-out; one rating per reservation; the average is recalculated', async () => {
      const reviewOf = async (
        account: Account,
        roomIndex: number,
        rating: number,
        text?: string,
      ) => {
        const booking = (
          await book(account, hotel.hotelId, 9, 11, [
            { roomId: rooms[roomIndex].id, adults: 1 },
          ])
        ).body;
        await payAndConfirm(t, account.client, 'hotel', booking.id as string);
        // Not Completed yet: no review.
        const early = await account.client.post(
          `/api/hotel-bookings/${booking.id}/review`,
          { rating },
        );
        expect(early.status).toBe(409);
        // The check-out date is today: still Confirmed. Yesterday: Completed.
        const at = (offset: number) => new Date(`${day(offset)}T00:00:00.000Z`);
        await t
          .collection('hotelbookings')
          .updateOne(
            { _id: t.oid(booking.id as string) },
            { $set: { checkIn: at(-3), checkOut: at(0) } },
          );
        await t.service(HotelBookingLifecycleService).completeStays();
        expect(
          (await bookingDetails(account.client, 'hotel', booking.id as string))
            .body.status,
        ).toBe('confirmed');
        await t
          .collection('hotelbookings')
          .updateOne(
            { _id: t.oid(booking.id as string) },
            { $set: { checkIn: at(-3), checkOut: at(-1) } },
          );
        await t
          .collection('roomnights')
          .deleteMany({ bookingId: t.oid(booking.id as string) });
        await t.service(HotelBookingLifecycleService).completeStays();
        expect(
          (await bookingDetails(account.client, 'hotel', booking.id as string))
            .body.status,
        ).toBe('completed');
        // HTL-23: no review yet, so the details say review null.
        expect(
          (await bookingDetails(account.client, 'hotel', booking.id as string))
            .body.review,
        ).toBeNull();
        const res = await account.client.post(
          `/api/hotel-bookings/${booking.id}/review`,
          { rating, ...(text ? { text } : {}) },
        );
        return { bookingId: booking.id as string, res };
      };
      const second = await t.user('Second Reviewer');
      const first = await reviewOf(guest, 0, 5, 'Lovely stay');
      expect(first.res.status).toBe(201);
      expect(first.res.body).toMatchObject({
        rating: 5,
        text: 'Lovely stay',
        author: { name: 'Stay Guest' },
      });
      // HTL-23: the reservation details show the user's own review (with hidden), so the
      // details page can offer edit and delete after a reload.
      expect(
        (await bookingDetails(guest.client, 'hotel', first.bookingId)).body
          .review,
      ).toMatchObject({
        id: first.res.body.id,
        rating: 5,
        text: 'Lovely stay',
        author: { name: 'Stay Guest' },
        reply: null,
        hidden: false,
      });
      // One rating per reservation.
      expect(
        (
          await guest.client.post(
            `/api/hotel-bookings/${first.bookingId}/review`,
            { rating: 1 },
          )
        ).status,
      ).toBe(409);
      const other = await reviewOf(second, 1, 2);
      expect(other.res.status).toBe(201);

      // GEN-09: a review can be reported like a post, comment or itinerary, once per user, and
      // the admin sees the report.
      const reported = await second.client.post('/api/reports', {
        contentType: 'review',
        contentId: first.res.body.id,
        reason: 'Fake review',
      });
      expect(reported.status).toBe(201);
      expect(reported.body).toMatchObject({
        contentType: 'review',
        contentId: first.res.body.id,
        reason: 'Fake review',
        status: 'open',
      });
      expect(
        (
          await second.client.post('/api/reports', {
            contentType: 'review',
            contentId: first.res.body.id,
            reason: 'Again',
          })
        ).status,
      ).toBe(409);
      const openReports = await (
        await t.admin()
      ).get('/api/admin/reports', { query: { status: 'open' } });
      expect(
        (openReports.body.items as any[]).some(
          (r) => r.id === reported.body.id && r.contentType === 'review',
        ),
      ).toBe(true);
      // GEN-10 + Khaled decision 1 Dec 2026: the admin reaches a reported review through its hotel.
      expect(
        (openReports.body.items as any[]).find(
          (r) => r.id === reported.body.id,
        ),
      ).toMatchObject({ hotelId: hotel.hotelId });

      // HTL-24: average, number of ratings, reviews newest first.
      let page = await t.guest().get(`/api/hotels/${hotel.hotelId}/reviews`);
      expect(page.status).toBe(200);
      expect(page.body).toMatchObject({
        averageRating: 3.5,
        ratingCount: 2,
        total: 2,
      });
      expect((page.body.items as any[]).map((r) => r.rating)).toEqual([2, 5]);
      expect(
        (await t.guest().get(`/api/hotels/${hotel.hotelId}`)).body,
      ).toMatchObject({ averageRating: 3.5, ratingCount: 2 });
      // HTL-12: the rating filter and the rating sort use it.
      const query = {
        city: 'paris',
        checkIn: day(30),
        checkOut: day(31),
        guests: 1,
      };
      expect(ids(await search({ ...query, minRating: 3.5 }))).toContain(
        hotel.hotelId,
      );
      expect(ids(await search({ ...query, minRating: 4 }))).not.toContain(
        hotel.hotelId,
      );

      // Validation: rating 1-5, text up to 1000 characters; only the owner of the reservation.
      const reviewId = first.res.body.id as string;
      expect(
        (await guest.client.patch(`/api/reviews/${reviewId}`, { rating: 6 }))
          .status,
      ).toBe(400);
      expect(
        (await guest.client.patch(`/api/reviews/${reviewId}`, { rating: 0 }))
          .status,
      ).toBe(400);
      expect(
        (
          await guest.client.patch(`/api/reviews/${reviewId}`, {
            text: 'x'.repeat(1001),
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await guest.client.patch(`/api/reviews/${reviewId}`, {
            text: 'x'.repeat(1000),
          })
        ).status,
      ).toBe(200);
      expect(
        (await second.client.patch(`/api/reviews/${reviewId}`, { rating: 1 }))
          .status,
      ).toBe(403);
      expect(
        (await second.client.delete(`/api/reviews/${reviewId}`)).status,
      ).toBe(403);
      expect(
        (
          await second.client.post(
            `/api/hotel-bookings/${first.bookingId}/review`,
            { rating: 3 },
          )
        ).status,
      ).toBe(404);

      // Edit: 5 -> 3 gives (3 + 2) / 2 = 2.5. Delete: only the other rating (2) remains.
      expect(
        (await guest.client.patch(`/api/reviews/${reviewId}`, { rating: 3 }))
          .status,
      ).toBe(200);
      page = await t.guest().get(`/api/hotels/${hotel.hotelId}/reviews`);
      expect(page.body).toMatchObject({ averageRating: 2.5, ratingCount: 2 });
      expect(
        (await bookingDetails(guest.client, 'hotel', first.bookingId)).body
          .review,
      ).toMatchObject({ id: reviewId, rating: 3 });
      expect(
        (await guest.client.delete(`/api/reviews/${reviewId}`)).status,
      ).toBe(204);
      page = await t.guest().get(`/api/hotels/${hotel.hotelId}/reviews`);
      expect(page.body).toMatchObject({
        averageRating: 2,
        ratingCount: 1,
        total: 1,
      });
      // HTL-23: after the delete the details say review null again (a new review is allowed).
      expect(
        (await bookingDetails(guest.client, 'hotel', first.bookingId)).body
          .review,
      ).toBeNull();

      // HTL-20: completed stays are listed under Past.
      const past = await guest.client.get('/api/hotel-bookings', {
        query: { group: 'past' },
      });
      expect(
        (past.body.items as any[]).map((b) => [b.id, b.status]),
      ).toContainEqual([first.bookingId, 'completed']);
    });

    // Source: Q26 ANSWER (01-questions.md:70): hidden reviews are excluded from the hotel's
    // averageRating and ratingCount (HTL-24, Mandatory row 55; GEN-10 hide/unhide/delete, row 94).
    // HTL-12 (row 46): the minimum-rating filter uses the same average.
    it('HTL-24, GEN-10 (Q26): hidden reviews leave the average and the number of ratings; unhiding puts them back, once', async () => {
      const own = await hotelWithModerator(t, {
        cityId: 'paris',
        countryCode: 'FR',
      });
      const room = await addRoom(own, { pricePerNight: 8000 });
      const admin = await t.admin();
      // A Completed stay (check-out yesterday) and its rating.
      const review = async (name: string, rating: number) => {
        const account = await t.user(name);
        const booking = (
          await book(account, own.hotelId, 9, 11, [
            { roomId: room.id, adults: 1 },
          ])
        ).body;
        await payAndConfirm(t, account.client, 'hotel', booking.id as string);
        const at = (offset: number) => new Date(`${day(offset)}T00:00:00.000Z`);
        await t
          .collection('hotelbookings')
          .updateOne(
            { _id: t.oid(booking.id as string) },
            { $set: { checkIn: at(-3), checkOut: at(-1) } },
          );
        await t
          .collection('roomnights')
          .deleteMany({ bookingId: t.oid(booking.id as string) });
        await t.service(HotelBookingLifecycleService).completeStays();
        const res = await account.client.post(
          `/api/hotel-bookings/${booking.id}/review`,
          { rating },
        );
        expect(res.status).toBe(201);
        return { account, id: res.body.id as string };
      };
      const aggregate = async () => {
        const page = await t.guest().get(`/api/hotels/${own.hotelId}/reviews`);
        const hotelPage = await t.guest().get(`/api/hotels/${own.hotelId}`);
        expect({
          averageRating: hotelPage.body.averageRating,
          ratingCount: hotelPage.body.ratingCount,
        }).toEqual({
          averageRating: page.body.averageRating,
          ratingCount: page.body.ratingCount,
        });
        return {
          averageRating: page.body.averageRating as number,
          ratingCount: page.body.ratingCount as number,
        };
      };
      const found = async (minRating: number) =>
        ids(
          await search({
            city: 'paris',
            checkIn: day(30),
            checkOut: day(31),
            guests: 1,
            minRating,
          }),
        ).includes(own.hotelId);
      const setHidden = (id: string, action: 'hide' | 'unhide') =>
        admin.patch(`/api/admin/content/review/${id}/${action}`, {});

      const a = await review('Hidden Rating A', 1);
      const b = await review('Hidden Rating B', 5);
      const c = await review('Hidden Rating C', 3);
      // (1 + 5 + 3) / 3 = 3.
      expect(await aggregate()).toEqual({ averageRating: 3, ratingCount: 3 });
      expect(await found(3)).toBe(true);
      expect(await found(4)).toBe(false);

      // Hidden directly, by several requests at once: taken off once. (5 + 3) / 2 = 4.
      const hides = await Promise.all(
        [1, 2, 3].map(() => setHidden(a.id, 'hide')),
      );
      expect(hides.map((r) => r.status)).toEqual([200, 200, 200]);
      expect(await aggregate()).toEqual({ averageRating: 4, ratingCount: 2 });
      // HTL-12: the rating filter uses the same average.
      expect(await found(4)).toBe(true);

      // The author changes the rating of the hidden review (1 -> 4): still not counted.
      expect(
        (await a.account.client.patch(`/api/reviews/${a.id}`, { rating: 4 }))
          .status,
      ).toBe(200);
      expect(await aggregate()).toEqual({ averageRating: 4, ratingCount: 2 });

      // Unhidden twice: counted again once, with its current rating. (4 + 5 + 3) / 3 = 4.
      expect((await setHidden(a.id, 'unhide')).status).toBe(200);
      expect((await setHidden(a.id, 'unhide')).status).toBe(200);
      expect(await aggregate()).toEqual({ averageRating: 4, ratingCount: 3 });

      // Hidden through a report. (4 + 5) / 2 = 4.5.
      const reported = await (
        await t.user()
      ).client.post('/api/reports', {
        contentType: 'review',
        contentId: c.id,
        reason: 'Fake review',
      });
      expect(reported.status).toBe(201);
      expect(
        (
          await admin.patch(`/api/admin/reports/${reported.body.id}`, {
            action: 'hide',
          })
        ).status,
      ).toBe(200);
      expect(await aggregate()).toEqual({ averageRating: 4.5, ratingCount: 2 });

      // A hidden review deleted by its author is not taken off a second time.
      expect(
        (await c.account.client.delete(`/api/reviews/${c.id}`)).status,
      ).toBe(204);
      expect(await aggregate()).toEqual({ averageRating: 4.5, ratingCount: 2 });

      // A hidden review deleted by an admin is not taken off a second time. Only 4 remains.
      expect((await setHidden(b.id, 'hide')).status).toBe(200);
      expect(await aggregate()).toEqual({ averageRating: 4, ratingCount: 1 });
      expect(
        (await admin.delete(`/api/admin/content/review/${b.id}`)).status,
      ).toBe(204);
      expect(await aggregate()).toEqual({ averageRating: 4, ratingCount: 1 });

      // Every rating hidden: no ratings, so the rating filter excludes the hotel (HTL-12, "unrated
      // hotels are excluded"). Average 0 when there are no ratings: not in source (Q0).
      expect((await setHidden(a.id, 'hide')).status).toBe(200);
      expect(await aggregate()).toEqual({ averageRating: 0, ratingCount: 0 });
      expect(await found(1)).toBe(false);
      expect((await setHidden(a.id, 'unhide')).status).toBe(200);
      expect(await aggregate()).toEqual({ averageRating: 4, ratingCount: 1 });
      expect(await found(4)).toBe(true);
    });
  });

  // HTL-22 (Mandatory row 53) + Q21 ANSWER (01-questions.md): "moderators (own provider's bookings)
  // can: view + export passenger list; cancel a booking; edit booking details" + Q24 ANSWER: "edit
  // booking details = names/contact only (passenger names, guest names, contact details); no
  // dates/rooms/seats/flights". GEN-11 (row 95): "Confirmed -> Cancelled (user or provider
  // cancellation)". PAY-03 (row 58): "provider-initiated cancellations at 100%", refund through
  // Stripe, status on the booking details, in-app notification. Not in source (Q0): routes, CSV
  // columns, Confirmed + Completed in the CSV (as FLT-29), editable statuses, status codes, texts.
  describe('HTL-22 + Q21/Q24: the hotel moderator exports, cancels and edits reservations (GEN-11, PAY-03)', () => {
    let hotel: HotelSetup;
    let guest: Account;
    let rooms: { id: string; roomNumber: string }[];
    const base = () => `/api/hotels/${hotel.hotelId}/reservations`;
    beforeAll(async () => {
      hotel = await hotelWithModerator(t);
      // A user cancelling 20 days before would get 50%; the hotel's cancellation gives 100%.
      await hotel.moderator.client.put(
        `/api/hotels/${hotel.hotelId}/policies`,
        {
          checkInTime: '14:00',
          checkOutTime: '12:00',
          cancellationTiers: [{ daysBefore: 14, refundPercentage: 50 }],
        },
      );
      rooms = [
        await addRoom(hotel, { roomNumber: unique('A').slice(-6) }),
        await addRoom(hotel, { roomNumber: unique('B').slice(-6) }),
        await addRoom(hotel, { roomNumber: unique('C').slice(-6) }),
      ];
      guest = await t.user('Export Guest');
    });

    const confirmedStay = async (
      roomIds: string[],
      checkIn: number,
      checkOut: number,
    ) => {
      const created = await book(
        guest,
        hotel.hotelId,
        checkIn,
        checkOut,
        roomIds.map((roomId) => ({ roomId, adults: 1 })),
      );
      expect(created.status).toBe(201);
      const { booking } = await payAndConfirm(
        t,
        guest.client,
        'hotel',
        created.body.id as string,
      );
      return booking as { id: string; reference: string; totalAmount: number };
    };

    it('export: CSV of the Confirmed and Completed reservations of this hotel; nobody else may export', async () => {
      const confirmed = await confirmedStay([rooms[0].id, rooms[1].id], 30, 32);
      const completed = await confirmedStay([rooms[2].id], 40, 41);
      await t
        .collection('hotelbookings')
        .updateOne(
          { _id: t.oid(completed.id) },
          { $set: { status: 'completed' } },
        );
      const pending = await book(guest, hotel.hotelId, 50, 51, [
        { roomId: rooms[2].id, adults: 1 },
      ]);
      expect(pending.status).toBe(201);

      const res = await hotel.moderator.client.get(`${base()}/export`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="reservations-${hotel.hotelId}.csv"`,
      );
      expect(res.text.split('\n')).toEqual([
        'reference,guestName,guestEmail,guestPhone,rooms,checkIn,checkOut,status',
        `${confirmed.reference},Export Guest,${guest.email},,${rooms[0].roomNumber}; ${rooms[1].roomNumber},${day(30)},${day(32)},confirmed`,
        `${completed.reference},Export Guest,${guest.email},,${rooms[2].roomNumber},${day(40)},${day(41)},completed`,
        '',
      ]);

      const other = await hotelWithModerator(t);
      expect(
        (await other.moderator.client.get(`${base()}/export`)).status,
      ).toBe(403);
      expect((await guest.client.get(`${base()}/export`)).status).toBe(403);
      expect((await t.guest().get(`${base()}/export`)).status).toBe(401);
    });

    it('edit (Q24): guest name, email and phone change on a Confirmed reservation; the list and the CSV show them', async () => {
      const stay = await confirmedStay([rooms[0].id], 60, 62);
      const res = await hotel.moderator.client.patch(`${base()}/${stay.id}`, {
        guestName: '  Mona Ali ',
        guestEmail: 'mona@example.com',
        guestPhone: '+20 100 123 4567',
      });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: stay.id,
        reference: stay.reference,
        guest: {
          id: guest.id,
          name: 'Mona Ali',
          email: 'mona@example.com',
          phone: '+20 100 123 4567',
        },
        rooms: [
          {
            roomId: rooms[0].id,
            roomNumber: rooms[0].roomNumber,
            type: 'Double',
          },
        ],
        checkIn: day(60),
        checkOut: day(62),
        status: 'confirmed',
      });
      const list = await hotel.moderator.client.get(base(), {
        query: { status: 'confirmed', from: day(60), to: day(61) },
      });
      expect(list.body.items).toEqual([res.body]);
      const csv = await hotel.moderator.client.get(`${base()}/export`);
      expect(csv.text.split('\n')).toContain(
        `${stay.reference},Mona Ali,mona@example.com,+20 100 123 4567,${rooms[0].roomNumber},${day(60)},${day(62)},confirmed`,
      );

      // Only the sent fields change.
      const nameOnly = await hotel.moderator.client.patch(
        `${base()}/${stay.id}`,
        { guestName: 'Mona A.' },
      );
      expect(nameOnly.body.guest).toEqual({
        id: guest.id,
        name: 'Mona A.',
        email: 'mona@example.com',
        phone: '+20 100 123 4567',
      });
    });

    it('edit (Q24): dates, rooms, status and any other field are refused with 400 and nothing changes', async () => {
      const stay = await confirmedStay([rooms[1].id], 64, 65);
      const res = await hotel.moderator.client.patch(`${base()}/${stay.id}`, {
        guestName: 'Changed',
        checkIn: day(70),
        rooms: [],
        status: 'cancelled',
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        'Only the guest name and contact can be changed (guestName, guestEmail, guestPhone). Not allowed: checkIn, rooms, status.',
      );
      const empty = await hotel.moderator.client.patch(
        `${base()}/${stay.id}`,
        {},
      );
      expect(empty.status).toBe(400);
      expect(empty.body.message).toBe(
        'Send at least one of guestName, guestEmail, guestPhone.',
      );
      const badEmail = await hotel.moderator.client.patch(
        `${base()}/${stay.id}`,
        { guestEmail: 'not-an-email', guestName: '' },
      );
      expect(badEmail.status).toBe(400);
      expect(
        (badEmail.body.fieldErrors as { field: string }[])
          .map((e) => e.field)
          .sort(),
      ).toEqual(['guestEmail', 'guestName']);
      const badPhone = await hotel.moderator.client.patch(
        `${base()}/${stay.id}`,
        { guestPhone: 'abc' },
      );
      expect(badPhone.status).toBe(400);
      const row = await t
        .collection('hotelbookings')
        .findOne({ _id: t.oid(stay.id) });
      expect(row).toMatchObject({ status: 'confirmed' });
      expect(row!.guestName).toBeUndefined();
      expect(row!.guestEmail).toBeUndefined();
      expect(row!.guestPhone).toBeUndefined();
      expect((row!.checkIn as Date).toISOString().slice(0, 10)).toBe(day(64));
    });

    it('edit: only the moderator of this hotel, only a Confirmed reservation of this hotel', async () => {
      const stay = await confirmedStay([rooms[2].id], 66, 67);
      const body = { guestName: 'Someone Else' };
      const other = await hotelWithModerator(t);
      expect(
        (await other.moderator.client.patch(`${base()}/${stay.id}`, body))
          .status,
      ).toBe(403);
      expect(
        (await guest.client.patch(`${base()}/${stay.id}`, body)).status,
      ).toBe(403);
      expect((await t.guest().patch(`${base()}/${stay.id}`, body)).status).toBe(
        401,
      );
      // The reservation id under another hotel's path.
      const foreign = await other.moderator.client.patch(
        `/api/hotels/${other.hotelId}/reservations/${stay.id}`,
        body,
      );
      expect(foreign.status).toBe(404);
      expect(foreign.body.message).toBe('Reservation not found.');
      const pending = await book(guest, hotel.hotelId, 68, 69, [
        { roomId: rooms[2].id, adults: 1 },
      ]);
      const notConfirmed = await hotel.moderator.client.patch(
        `${base()}/${pending.body.id}`,
        body,
      );
      expect(notConfirmed.status).toBe(409);
      expect(notConfirmed.body.message).toBe(
        'This reservation is pending_payment; only a confirmed reservation can be changed.',
      );
    });

    it('cancel (GEN-11 provider cancellation, PAY-03 100%): Cancelled, rooms released, full refund, the user is notified', async () => {
      const stay = await confirmedStay([rooms[0].id, rooms[1].id], 20, 22);
      // The user would get 50% (tier 14 days).
      expect(
        (await bookingDetails(guest.client, 'hotel', stay.id)).body
          .cancellation,
      ).toMatchObject({ refundPercentage: 50 });

      const res = await hotel.moderator.client.post(
        `${base()}/${stay.id}/cancel`,
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: stay.id,
        status: 'cancelled',
        refund: {
          amount: stay.totalAmount,
          refundPercentage: 100,
          tierDaysBefore: null,
          reason: 'provider_cancellation',
        },
      });
      expect(
        await t
          .collection('roomnights')
          .countDocuments({ bookingId: t.oid(stay.id) }),
      ).toBe(0);
      const refund = await t.eventually(async () => {
        const details = await bookingDetails(guest.client, 'hotel', stay.id);
        return details.body.refund?.status === 'refunded'
          ? details.body.refund
          : undefined;
      }, 'the hotel-cancellation refund');
      expect(
        await t.stripe.refunds.retrieve(refund.stripeRefundId as string),
      ).toMatchObject({ amount: stay.totalAmount, status: 'succeeded' });
      // PAY-03 refundSentence(): the text follows the refund status the cancellation got.
      const amount = `${(stay.totalAmount / 100).toFixed(2)} USD`;
      const note = (await notifications(guest.client)).find(
        (n) => n.title === 'Hotel reservation cancelled by the hotel',
      );
      expect(note?.message).toBe(
        `The hotel cancelled reservation ${stay.reference} (${hotel.name}, ${day(20)} to ${day(22)} (2 nights), 2 rooms). ${
          res.body.refund.status === 'refunded'
            ? `${amount} has been refunded.`
            : `A refund of ${amount} is being processed.`
        }`,
      );
      // GEN-11: Cancelled is final.
      const again = await hotel.moderator.client.post(
        `${base()}/${stay.id}/cancel`,
      );
      expect(again.status).toBe(409);
      expect(again.body.message).toBe(
        'This reservation is cancelled; only a confirmed reservation can be cancelled.',
      );
    });

    it('cancel: refused for a reservation that is not Confirmed, on the check-in date, for others and for another hotel', async () => {
      const pending = await book(guest, hotel.hotelId, 80, 81, [
        { roomId: rooms[0].id, adults: 1 },
      ]);
      const notPaid = await hotel.moderator.client.post(
        `${base()}/${pending.body.id}/cancel`,
      );
      expect(notPaid.status).toBe(409);
      expect(notPaid.body.message).toBe(
        'This reservation is pending_payment; only a confirmed reservation can be cancelled.',
      );

      const stay = await confirmedStay([rooms[1].id], 82, 83);
      const other = await hotelWithModerator(t);
      expect(
        (await other.moderator.client.post(`${base()}/${stay.id}/cancel`))
          .status,
      ).toBe(403);
      expect(
        (await guest.client.post(`${base()}/${stay.id}/cancel`)).status,
      ).toBe(403);
      expect((await t.guest().post(`${base()}/${stay.id}/cancel`)).status).toBe(
        401,
      );
      expect(
        (
          await other.moderator.client.post(
            `/api/hotels/${other.hotelId}/reservations/${stay.id}/cancel`,
          )
        ).status,
      ).toBe(404);

      await t
        .collection('hotelbookings')
        .updateOne(
          { _id: t.oid(stay.id) },
          { $set: { checkIn: new Date(`${day(0)}T00:00:00.000Z`) } },
        );
      const late = await hotel.moderator.client.post(
        `${base()}/${stay.id}/cancel`,
      );
      expect(late.status).toBe(409);
      expect(late.body.message).toBe(
        'The check-in date has been reached; the reservation can no longer be cancelled.',
      );
      expect(
        (await bookingDetails(guest.client, 'hotel', stay.id)).body.status,
      ).toBe('confirmed');
    });
  });

  // New endpoint (MILESTONE2_FRONTEND_SPEC section 8, decided by the team leader 23 Nov): the hotel
  // moderator's own rooms (P-43, P-44). HTL-03 room fields, HTL-04 / HTL-06 ranges, HTL-06 delete
  // only if never reserved (everReserved), ACC-11 / ACC-13 own hotel only, GEN-05 10 per page,
  // PAY-04 platform currency, room number A to Z.
  describe('GET /api/hotels/:id/rooms (P-43, HTL-03, HTL-06, ACC-13)', () => {
    let own: HotelSetup;
    const list = (query: Record<string, string | number> = {}, setup = own) =>
      setup.moderator.client.get(`/api/hotels/${setup.hotelId}/rooms`, {
        query,
      });
    beforeAll(async () => {
      own = await hotelWithModerator(t);
    });

    it('lists the own rooms by room number, as Room objects with ranges, currency and everReserved', async () => {
      const r2 = await addRoom(own, {
        roomNumber: '102',
        type: 'Twin',
        beds: 2,
        maxOccupancy: 2,
        pricePerNight: 12000,
      });
      const r1 = await addRoom(own, {
        roomNumber: '101',
        availableFrom: 5,
        availableTo: 9,
      });
      const res = await list();
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        page: 1,
        pageSize: 10,
        total: 2,
        totalPages: 1,
      });
      expect((res.body.items as any[]).map((r) => r.id)).toEqual([
        r1.id,
        r2.id,
      ]);
      expect(res.body.items[0]).toMatchObject({
        id: r1.id,
        hotelId: own.hotelId,
        roomNumber: '101',
        active: true,
        currency: 'USD',
        availableRanges: [{ from: day(5), to: day(9) }],
        blockedRanges: [],
        everReserved: false,
      });
      expect(res.body.items[1]).toMatchObject({
        roomNumber: '102',
        type: 'Twin',
        beds: 2,
        maxOccupancy: 2,
        pricePerNight: 12000,
      });
    });

    // PAY-04 (Mandatory row 98) + Q-G19-1 answer (team leader, 4 Dec): the list carries the platform
    // currency at the top, so the Add room price field names it even before the first room exists
    // (F-fe-hotel-dashboard-7, GEN-15). Expected: PLATFORM_CURRENCY of backend/.env.
    it('PAY-04, Q-G19-1: the rooms list carries the platform currency, also for a hotel without rooms', async () => {
      const platform = process.env.PLATFORM_CURRENCY;
      expect(platform).toMatch(/^[A-Z]{3}$/);
      const empty = await hotelWithModerator(t);
      const none = await list({}, empty);
      expect(none.status).toBe(200);
      expect(none.body.total).toBe(0);
      expect(none.body.currency).toBe(platform);
      await addRoom(empty, { roomNumber: '301' });
      const one = await list({}, empty);
      expect(one.body.total).toBe(1);
      expect(one.body.currency).toBe(platform);
    });

    it('everReserved is true once the room has been reserved (HTL-06)', async () => {
      const other = await hotelWithModerator(t);
      const room = await addRoom(other, { roomNumber: '201' });
      // its own user: the suite runs longer than the 15-minute access token of the user logged in at the start
      const guest = await t.user('Hotel Guest everReserved');
      const held = await book(guest, other.hotelId, 30, 32, [
        { roomId: room.id, adults: 1 },
      ]);
      expect(held.status).toBe(201);
      const res = await list({}, other);
      expect(res.body.items[0]).toMatchObject({
        id: room.id,
        everReserved: true,
      });
    });

    it('filters by active', async () => {
      const other = await hotelWithModerator(t);
      const on = await addRoom(other, { roomNumber: '301' });
      const off = await addRoom(other, { roomNumber: '302' });
      expect(
        (
          await other.moderator.client.patch(
            `/api/hotels/${other.hotelId}/rooms/${off.id}`,
            { active: false },
          )
        ).status,
      ).toBe(200);
      const ids = async (query: Record<string, string>) =>
        ((await list(query, other)).body.items as any[]).map((r) => r.id);
      expect(await ids({ active: 'true' })).toEqual([on.id]);
      expect(await ids({ active: 'false' })).toEqual([off.id]);
      expect(await ids({})).toEqual([on.id, off.id]);
      expect((await list({ active: 'maybe' }, other)).status).toBe(400);
    });

    it('pages 10 rooms per page (GEN-05)', async () => {
      const other = await hotelWithModerator(t);
      for (let i = 0; i < 11; i++) {
        await addRoom(other, {
          roomNumber: `4${String(i).padStart(2, '0')}`,
          noAvailability: true,
        });
      }
      const first = await list({}, other);
      expect(first.body).toMatchObject({
        page: 1,
        pageSize: 10,
        total: 11,
        totalPages: 2,
      });
      expect(first.body.items).toHaveLength(10);
      const second = await list({ page: 2 }, other);
      expect((second.body.items as any[]).map((r) => r.roomNumber)).toEqual([
        '410',
      ]);
    });

    it('only the moderator of this hotel may read it (ACC-11, ACC-13); unknown hotel 404', async () => {
      const other = await hotelWithModerator(t);
      const path = `/api/hotels/${own.hotelId}/rooms`;
      expect((await t.guest().get(path)).status).toBe(401);
      expect((await (await t.user()).client.get(path)).status).toBe(403);
      expect((await (await t.admin()).get(path)).status).toBe(403);
      expect((await other.moderator.client.get(path)).status).toBe(403);
      expect(
        (
          await own.moderator.client.get(
            '/api/hotels/665f1c2a9b1e8a00123400a1/rooms',
          )
        ).status,
      ).toBe(404);
    });
  });

  // source: Mandatory row 14 (ACC-15) "existing Confirmed bookings remain valid. Affected parties
  // receive an in-app notification."; PDF 8.2 "Affected parties must receive an in-app
  // notification."; Mandatory row 85 (GEN-01) "provider suspension". Users with a Confirmed
  // reservation are affected parties; a pending hold is not a Confirmed booking (Q0, same choice
  // as for airlines). Title "deactivated": not in source (Q0).
  describe('ACC-15 deactivating a hotel (Mandatory row 14, PDF 8.2 "affected parties")', () => {
    it('notifies the user with a Confirmed reservation; the reservation stays Confirmed; a pending hold gets no message', async () => {
      const admin = await t.admin();
      const own = await hotelWithModerator(t);
      const room = await addRoom(own);
      const other = await addRoom(own);
      const booked = await t.user('Booked Hotel Guest');
      const holding = await t.user('Holding Hotel Guest');
      const reservation = await book(booked, own.hotelId, 20, 22, [
        { roomId: room.id, adults: 1 },
      ]);
      expect(reservation.status).toBe(201);
      await payAndConfirm(t, booked.client, 'hotel', reservation.body.id);
      expect(
        (
          await book(holding, own.hotelId, 20, 22, [
            { roomId: other.id, adults: 1 },
          ])
        ).status,
      ).toBe(201);

      const off = await admin.patch(
        `/api/admin/providers/hotel/${own.hotelId}/deactivate`,
        { reason: 'Health inspection failed' },
      );
      expect(off.status).toBe(200);

      const messages = (await notifications(booked.client)).filter((n) =>
        /deactivated/i.test(n.title),
      );
      expect(messages).toHaveLength(1);
      expect(messages[0].message).toContain('Health inspection failed');
      expect(
        (await notifications(holding.client)).some((n) =>
          /deactivated/i.test(n.title),
        ),
      ).toBe(false);
      expect(
        (await bookingDetails(booked.client, 'hotel', reservation.body.id)).body
          .status,
      ).toBe('confirmed');
    });

    // source: Mandatory row 14 (ACC-15) "deactivate and reactivate a hotel or airline"; Mandatory
    // row 100 (GEN-13) "All validation, business rules and authorisation shall be enforced by the
    // backend regardless of frontend checks"; Khaled decision 2026-12-04 (STATE.md Decisions,
    // "Block all pages, but keep reservations"): every moderator management action of a
    // deactivated hotel is blocked, as for airlines (403 "This airline is deactivated."). Status
    // 403 and the text "This hotel is deactivated." are Khaled's instruction (mirror the airline).
    it('the moderator of a deactivated hotel gets 403 "This hotel is deactivated." on every management route', async () => {
      const admin = await t.admin();
      const own = await hotelWithModerator(t);
      const room = await addRoom(own);
      expect(
        (
          await admin.patch(
            `/api/admin/providers/hotel/${own.hotelId}/deactivate`,
            { reason: 'Audit' },
          )
        ).status,
      ).toBe(200);
      const mod = own.moderator.client;
      const base = `/api/hotels/${own.hotelId}`;

      const attempts = {
        'PATCH hotel': await mod.patch(base, undefined, {
          fields: { name: 'Blocked edit' },
        }),
        'GET rooms': await mod.get(`${base}/rooms`),
        'POST room': await mod.post(`${base}/rooms`, {
          roomNumber: unique('R').slice(-8),
          type: 'Double',
          beds: 2,
          maxOccupancy: 2,
          pricePerNight: 10000,
        }),
        'PATCH room': await mod.patch(`${base}/rooms/${room.id}`, {
          pricePerNight: 20000,
        }),
        'POST availability': await mod.post(
          `${base}/rooms/${room.id}/availability`,
          { from: day(130), to: day(140) },
        ),
        'PATCH availability': await mod.patch(
          `${base}/rooms/${room.id}/availability`,
          { action: 'block', from: day(15), to: day(16) },
        ),
        'GET calendar': await mod.get(`${base}/availability`, {
          query: { from: day(10), to: day(16) },
        }),
        'PUT policies': await mod.put(`${base}/policies`, {
          checkInTime: '15:00',
          checkOutTime: '11:00',
          cancellationTiers: [],
        }),
        'DELETE room': await mod.delete(`${base}/rooms/${room.id}`),
      };
      const outcome = Object.fromEntries(
        Object.entries(attempts).map(([name, res]) => [
          name,
          [res.status, res.body?.message],
        ]),
      );
      const blocked = [403, 'This hotel is deactivated.'];
      expect(outcome).toEqual({
        'PATCH hotel': blocked,
        'GET rooms': blocked,
        'POST room': blocked,
        'PATCH room': blocked,
        'POST availability': blocked,
        'PATCH availability': blocked,
        'GET calendar': blocked,
        'PUT policies': blocked,
        'DELETE room': blocked,
      });
      // Another hotel's moderator still gets the not-your-hotel 403 first (ACC-13, as for airlines).
      const other = await hotelWithModerator(t);
      const foreign = await other.moderator.client.put(`${base}/policies`, {
        checkInTime: '15:00',
        checkOutTime: '11:00',
        cancellationTiers: [],
      });
      expect(foreign.status).toBe(403);
      expect(foreign.body.message).toBe(
        'You can only manage the hotel you are assigned to.',
      );
    });

    // source: Khaled decision 2026-12-04 (STATE.md Decisions, "Block all pages, but keep
    // reservations"): the reservations list and the actions on existing reservations (view, export,
    // edit, cancel) stay open; Mandatory row 14 (ACC-15) "existing Confirmed bookings remain
    // valid"; HTL-22 (Mandatory row 53) and Q21/Q24 for the routes.
    it('the moderator of a deactivated hotel still lists, exports, edits and cancels its reservations', async () => {
      const admin = await t.admin();
      const own = await hotelWithModerator(t);
      const room = await addRoom(own);
      const guest = await t.user('Kept Hotel Guest');
      const stay = async (checkIn: number, checkOut: number) => {
        const created = await book(guest, own.hotelId, checkIn, checkOut, [
          { roomId: room.id, adults: 1 },
        ]);
        expect(created.status).toBe(201);
        await payAndConfirm(t, guest.client, 'hotel', created.body.id);
        return created.body.id as string;
      };
      const edited = await stay(30, 32);
      const cancelled = await stay(40, 42);
      expect(
        (
          await admin.patch(
            `/api/admin/providers/hotel/${own.hotelId}/deactivate`,
            { reason: 'Audit' },
          )
        ).status,
      ).toBe(200);
      const mod = own.moderator.client;
      const base = `/api/hotels/${own.hotelId}/reservations`;

      const list = await mod.get(base);
      expect(list.status).toBe(200);
      expect((list.body.items as any[]).map((r) => r.id).sort()).toEqual(
        [edited, cancelled].sort(),
      );
      const csv = await mod.get(`${base}/export`);
      expect(csv.status).toBe(200);
      expect(csv.text).toContain('Kept Hotel Guest');

      const edit = await mod.patch(`${base}/${edited}`, {
        guestName: 'Mona Ali',
      });
      expect(edit.status).toBe(200);
      expect(edit.body.guest.name).toBe('Mona Ali');
      const cancel = await mod.post(`${base}/${cancelled}/cancel`);
      expect(cancel.status).toBe(200);
      expect(cancel.body.status).toBe('cancelled');
    });
  });
});
