// System tests that close the Phase 4 hotel test gaps (06-tests.md branch 12): availability
// removal over holds, room edit limits and ownership, deleting reserved rooms, rating sort,
// policy boundaries, hotel profile edits and roles, unique references, declined payments, holds
// over Confirmed reservations, cancel refusals, review limits and the room list paging.
// Expected results come from the Excel sheet "Mandatory" (row in brackets), the project
// description and the answers in 01-questions.md. A value that is not in them is labelled
// "not in source (Q0)".
import { HotelBookingLifecycleService } from '../../src/hotel-bookings/hotel-booking-lifecycle.service';
import { Account, TestApp, day } from '../support/harness';
import {
  HotelSetup,
  acceptPolicies,
  addRoom,
  bookingDetails,
  hotelWithModerator,
  notifications,
  payAndConfirm,
} from '../support/scenarios';

describe('Hotels: gaps found by the Phase 4 test audit', () => {
  const t = new TestApp();
  let user: Account;
  beforeAll(async () => {
    await t.start();
    user = await t.user('Gap Guest');
  });
  afterAll(() => t.stop());

  const book = (
    account: Account,
    hotelId: string,
    checkIn: number,
    checkOut: number,
    roomIds: string[],
  ) =>
    account.client.post('/api/hotel-bookings', {
      hotelId,
      checkIn: day(checkIn),
      checkOut: day(checkOut),
      rooms: roomIds.map((roomId) => ({ roomId, adults: 1 })),
    });
  const at = (offset: number) => new Date(`${day(offset)}T00:00:00.000Z`);
  const bookingId = (res: { body: { id?: unknown } }) => res.body.id as string;
  const search = (query: Record<string, string | number | undefined>) =>
    t.guest().get('/api/hotels/search', { query });
  const ownRooms = (h: HotelSetup) =>
    h.moderator.client.get(`/api/hotels/${h.hotelId}/rooms`);
  const availability = (
    h: HotelSetup,
    roomId: string,
    action: string,
    from: number,
    to: number,
    who: Account = h.moderator,
  ) =>
    who.client.patch(`/api/hotels/${h.hotelId}/rooms/${roomId}/availability`, {
      action,
      from: day(from),
      to: day(to),
    });

  /** A paid (Confirmed) reservation. */
  async function confirmed(
    account: Account,
    h: HotelSetup,
    roomIds: string[],
    checkIn: number,
    checkOut: number,
  ): Promise<string> {
    const res = await book(account, h.hotelId, checkIn, checkOut, roomIds);
    expect(res.status).toBe(201);
    await payAndConfirm(t, account.client, 'hotel', bookingId(res));
    return bookingId(res);
  }
  /** A paid reservation whose check-out has passed and that the job has set to Completed. */
  async function completed(
    account: Account,
    h: HotelSetup,
    roomIds: string[],
  ): Promise<string> {
    const id = await confirmed(account, h, roomIds, 5, 7);
    await t
      .collection('hotelbookings')
      .updateOne(
        { _id: t.oid(id) },
        { $set: { checkIn: at(-3), checkOut: at(-1) } },
      );
    await t.collection('roomnights').deleteMany({ bookingId: t.oid(id) });
    await t.service(HotelBookingLifecycleService).completeStays();
    expect(
      (await bookingDetails(account.client, 'hotel', id)).body.status,
    ).toBe('completed');
    return id;
  }
  /** A Pending Payment hold that ran out and was set to Expired by the job. */
  async function expired(
    account: Account,
    h: HotelSetup,
    roomIds: string[],
    checkIn: number,
    checkOut: number,
  ): Promise<string> {
    const id = bookingId(
      await book(account, h.hotelId, checkIn, checkOut, roomIds),
    );
    await t
      .collection('hotelbookings')
      .updateOne(
        { _id: t.oid(id) },
        { $set: { holdExpiresAt: new Date(Date.now() - 1000) } },
      );
    await t
      .collection('roomnights')
      .updateMany(
        { bookingId: t.oid(id) },
        { $set: { expiresAt: new Date(Date.now() - 1000) } },
      );
    await t.service(HotelBookingLifecycleService).expireHolds();
    expect(
      (await bookingDetails(account.client, 'hotel', id)).body.status,
    ).toBe('expired');
    return id;
  }

  describe('HTL-05 / HTL-06 availability and room edits', () => {
    // source: Q4 ANSWER (01-questions.md:47) "Yes, protect Pending Payment too": HTL-05
    // availability removal is blocked by Confirmed AND Pending Payment reservations.
    it('F-t-hotels-3 (HTL-05, Q4): removing availability over a Pending Payment hold is refused and the ranges stay', async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h, { availableFrom: 20, availableTo: 40 });
      expect((await book(user, h.hotelId, 25, 27, [room.id])).status).toBe(201);
      expect((await availability(h, room.id, 'remove', 24, 26)).status).toBe(
        409,
      );
      expect((await availability(h, room.id, 'remove', 25, 26)).status).toBe(
        409,
      );
      const rooms = await ownRooms(h);
      expect(rooms.body.items[0].availableRanges).toEqual([
        { from: day(20), to: day(40) },
      ]);
    });

    // source: HTL-05 (row 40) "availability cannot be removed for dates with confirmed
    // reservations" and HTL-06 (row 41) "Blocking ... is rejected if it overlaps any Confirmed ...
    // reservation": the nights are check-in up to the night before check-out, both ends count.
    it('F-t-hotels-20 (HTL-05/06): a removal or block touching only the first or only the last reserved night is refused', async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h, { availableFrom: 20, availableTo: 40 });
      // Reserved nights: 25 and 26 (check-out on day 27).
      await confirmed(user, h, [room.id], 25, 27);
      expect((await availability(h, room.id, 'remove', 20, 25)).status).toBe(
        409,
      );
      expect((await availability(h, room.id, 'remove', 26, 30)).status).toBe(
        409,
      );
      expect((await availability(h, room.id, 'block', 20, 25)).status).toBe(
        409,
      );
      expect((await availability(h, room.id, 'block', 26, 30)).status).toBe(
        409,
      );
      // Touching only the days next to the reserved nights is allowed.
      const removed = await availability(h, room.id, 'remove', 20, 24);
      expect(removed.status).toBe(200);
      expect(removed.body.availableRanges).toEqual([
        { from: day(25), to: day(40) },
      ]);
      expect((await availability(h, room.id, 'block', 27, 30)).status).toBe(
        200,
      );
    });

    // source: HTL-05 matrix scenario 4 "Remove availability over dates without reservations ->
    // allowed": the first and the last bookable night can be removed on their own, the range
    // edges are inclusive.
    it('F-t-hotels-20 (HTL-05): the first and the last bookable night can each be removed alone', async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h, { availableFrom: 20, availableTo: 40 });
      const last = await availability(h, room.id, 'remove', 40, 45);
      expect(last.status).toBe(200);
      expect(last.body.availableRanges).toEqual([
        { from: day(20), to: day(39) },
      ]);
      const first = await availability(h, room.id, 'remove', 15, 20);
      expect(first.status).toBe(200);
      expect(first.body.availableRanges).toEqual([
        { from: day(21), to: day(39) },
      ]);
      // Nights that are not bookable at all: nothing to remove.
      expect((await availability(h, room.id, 'remove', 10, 20)).status).toBe(
        400,
      );
    });

    // source: HTL-05 (row 40) "same limits as HTL-03" (occupancy >= 1, price > 0, scenario 1 of the
    // matrix) and scenario 5 "Another hotel's room -> denied" (403 = not in source (Q0), the
    // status the other ownership checks of this module use).
    it('F-t-hotels-4 (HTL-05): a room edit with occupancy 0, beds 0 or price 0 or less is refused; the lowest valid values are saved', async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h, {
        beds: 2,
        maxOccupancy: 2,
        pricePerNight: 10000,
      });
      const edit = (body: unknown, who: Account = h.moderator) =>
        who.client.patch(`/api/hotels/${h.hotelId}/rooms/${room.id}`, body);
      for (const broken of [
        { maxOccupancy: 0 },
        { maxOccupancy: -1 },
        { beds: 0 },
        { pricePerNight: 0 },
        { pricePerNight: -100 },
      ]) {
        expect((await edit(broken)).status).toBe(400);
      }
      expect((await ownRooms(h)).body.items[0]).toMatchObject({
        beds: 2,
        maxOccupancy: 2,
        pricePerNight: 10000,
      });
      const lowest = await edit({ beds: 1, maxOccupancy: 1, pricePerNight: 1 });
      expect(lowest.status).toBe(200);
      expect(lowest.body).toMatchObject({
        beds: 1,
        maxOccupancy: 1,
        pricePerNight: 1,
      });

      const other = await hotelWithModerator(t);
      expect((await edit({ pricePerNight: 5 }, other.moderator)).status).toBe(
        403,
      );
      expect((await edit({ pricePerNight: 5 }, user)).status).toBe(403);
      expect(
        (
          await t.guest().patch(`/api/hotels/${h.hotelId}/rooms/${room.id}`, {
            pricePerNight: 5,
          })
        ).status,
      ).toBe(401);
      expect(
        (await availability(h, room.id, 'remove', 5, 6, other.moderator))
          .status,
      ).toBe(403);
      expect(
        (await availability(h, room.id, 'remove', 5, 6, user)).status,
      ).toBe(403);
      expect((await ownRooms(h)).body.items[0]).toMatchObject({
        pricePerNight: 1,
      });
    });

    // source: HTL-06 (row 41) "deletion is allowed only for rooms that have never been reserved";
    // matrix scenario 7 "Delete a room that has ever been reserved (even if past/cancelled) ->
    // rejected"; deactivation is rejected only for an overlapping Confirmed/Pending reservation.
    it('F-t-hotels-5 (HTL-06): a room whose only reservation is Expired, Cancelled or Completed cannot be deleted', async () => {
      const h = await hotelWithModerator(t);
      const [expiredRoom, cancelledRoom, completedRoom] = [
        await addRoom(h),
        await addRoom(h),
        await addRoom(h),
      ];
      await expired(user, h, [expiredRoom.id], 30, 32);
      const toCancel = await confirmed(user, h, [cancelledRoom.id], 30, 32);
      expect(
        (await user.client.post(`/api/hotel-bookings/${toCancel}/cancel`))
          .status,
      ).toBe(200);
      await completed(user, h, [completedRoom.id]);
      for (const room of [expiredRoom, cancelledRoom, completedRoom]) {
        expect(
          (
            await h.moderator.client.delete(
              `/api/hotels/${h.hotelId}/rooms/${room.id}`,
            )
          ).status,
        ).toBe(409);
        expect(
          await t.collection('rooms').countDocuments({ _id: t.oid(room.id) }),
        ).toBe(1);
      }
      // Without a Confirmed or Pending Payment reservation the room may still be deactivated.
      expect(
        (
          await h.moderator.client.patch(
            `/api/hotels/${h.hotelId}/rooms/${cancelledRoom.id}`,
            { active: false },
          )
        ).status,
      ).toBe(200);
    });

    // source: HTL-06 matrix scenario 8 "Another hotel's room -> denied" (403 = not in source (Q0)).
    it("F-t-hotels-5 (HTL-06): another hotel's moderator cannot block, deactivate or delete the room", async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h);
      const other = await hotelWithModerator(t);
      expect(
        (await availability(h, room.id, 'block', 5, 6, other.moderator)).status,
      ).toBe(403);
      expect(
        (
          await other.moderator.client.patch(
            `/api/hotels/${h.hotelId}/rooms/${room.id}`,
            { active: false },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await other.moderator.client.delete(
            `/api/hotels/${h.hotelId}/rooms/${room.id}`,
          )
        ).status,
      ).toBe(403);
      const mine = (await ownRooms(h)).body.items[0];
      expect(mine.active).toBe(true);
      expect(mine.availableRanges).toEqual([{ from: day(1), to: day(120) }]);
    });

    // source: HTL-04 (row 39) matrix scenario 5 "Another hotel's room -> denied" (403 = Q0).
    it("F-t-hotels-10 (HTL-04): another hotel's moderator, a user and a guest cannot add a bookable range", async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h, { noAvailability: true });
      const other = await hotelWithModerator(t);
      const path = `/api/hotels/${h.hotelId}/rooms/${room.id}/availability`;
      const body = { from: day(10), to: day(20) };
      expect((await other.moderator.client.post(path, body)).status).toBe(403);
      expect((await user.client.post(path, body)).status).toBe(403);
      expect((await t.guest().post(path, body)).status).toBe(401);
      expect((await ownRooms(h)).body.items[0].availableRanges).toEqual([]);
      // The moderator of this hotel can.
      expect((await h.moderator.client.post(path, body)).status).toBe(201);
    });
  });

  describe('HTL-12 rating sort', () => {
    // source: HTL-12 (row 46) "sort the results by that price or by rating"; unrated hotels are
    // not given a place by the source. Ascending by default, the sortOrder parameter and unrated
    // hotels last are not in source (Q0).
    it('F-t-hotels-6 (HTL-12): sortBy=rating orders hotels by their average rating, ascending by default (Q0)', async () => {
      const place = { cityId: 'london', countryCode: 'GB' };
      const low = await hotelWithModerator(t, place);
      const high = await hotelWithModerator(t, place);
      const none = await hotelWithModerator(t, place);
      // Prices differ from the rating order so that a price sort cannot pass for a rating sort.
      const lowRoom = await addRoom(low, { pricePerNight: 9000 });
      const highRoom = await addRoom(high, { pricePerNight: 3000 });
      await addRoom(none, { pricePerNight: 1000 });
      const rate = async (h: HotelSetup, roomId: string, rating: number) => {
        const id = await completed(user, h, [roomId]);
        const res = await user.client.post(`/api/hotel-bookings/${id}/review`, {
          rating,
        });
        expect(res.status).toBe(201);
      };
      await rate(low, lowRoom.id, 2);
      await rate(high, highRoom.id, 5);
      const mine = [low.hotelId, high.hotelId, none.hotelId];
      const query = {
        city: 'london',
        checkIn: day(30),
        checkOut: day(31),
        guests: 1,
      };
      const order = async (extra: Record<string, string>) =>
        ((await search({ ...query, ...extra })).body.items as { id: string }[])
          .map((h) => h.id)
          .filter((id) => mine.includes(id));
      expect(await order({ sortBy: 'rating' })).toEqual([
        low.hotelId,
        high.hotelId,
        none.hotelId,
      ]);
      expect(await order({ sortBy: 'rating', sortOrder: 'desc' })).toEqual([
        high.hotelId,
        low.hotelId,
        none.hotelId,
      ]);
      // The price sort is a different order (cheapest first).
      expect(await order({ sortBy: 'price' })).toEqual([
        none.hotelId,
        high.hotelId,
        low.hotelId,
      ]);
    });
  });

  describe('HTL-10 tier boundaries', () => {
    const tiers = [
      { daysBefore: 14, refundPercentage: 100 },
      { daysBefore: 3, refundPercentage: 40 },
    ];
    // source: HTL-10 (row 44) "unique days-before-check-in threshold (integer >=0) and a refund
    // percentage (0-100%)": 0 and 100 are inside, -1 and 101 outside.
    it('F-t-hotels-7 (HTL-10): a threshold of 0 and percentages 0 and 100 are saved; a negative percentage is refused', async () => {
      const h = await hotelWithModerator(t);
      const put = (cancellationTiers: unknown) =>
        h.moderator.client.put(`/api/hotels/${h.hotelId}/policies`, {
          checkInTime: '15:00',
          checkOutTime: '11:00',
          cancellationTiers,
        });
      expect(
        (
          await put([
            { daysBefore: 0, refundPercentage: 0 },
            { daysBefore: 365, refundPercentage: 100 },
          ])
        ).status,
      ).toBe(200);
      expect(
        (await t.guest().get(`/api/hotels/${h.hotelId}`)).body
          .cancellationTiers,
      ).toEqual([
        { daysBefore: 365, refundPercentage: 100 },
        { daysBefore: 0, refundPercentage: 0 },
      ]);
      expect(
        (await put([{ daysBefore: 5, refundPercentage: -1 }])).status,
      ).toBe(400);
      expect(
        (await put([{ daysBefore: 5, refundPercentage: 101 }])).status,
      ).toBe(400);
      expect(
        (await put([{ daysBefore: -1, refundPercentage: 50 }])).status,
      ).toBe(400);
      // The refused requests changed nothing.
      expect(
        (await t.guest().get(`/api/hotels/${h.hotelId}`)).body
          .cancellationTiers,
      ).toHaveLength(2);
    });

    // source: HTL-10 + FLT-09 (row 24) "the tier with the highest threshold not exceeding the days
    // remaining; if no tier applies, the refund is 0%": exactly at the threshold the tier applies.
    it('F-t-hotels-7 (HTL-10): the tier applies from exactly its threshold; one day less falls to the next tier, then to 0%', async () => {
      const h = await hotelWithModerator(t);
      await h.moderator.client.put(`/api/hotels/${h.hotelId}/policies`, {
        checkInTime: '15:00',
        checkOutTime: '11:00',
        cancellationTiers: tiers,
      });
      const room = await addRoom(h, { pricePerNight: 10000 });
      const id = await confirmed(user, h, [room.id], 40, 42);
      const preview = async (daysAhead: number) => {
        await t
          .collection('hotelbookings')
          .updateOne({ _id: t.oid(id) }, { $set: { checkIn: at(daysAhead) } });
        return (await bookingDetails(user.client, 'hotel', id)).body
          .cancellation;
      };
      // Total 2 x 10000 = 20000.
      expect(await preview(14)).toMatchObject({
        refundPercentage: 100,
        refundAmount: 20000,
      });
      expect(await preview(13)).toMatchObject({
        refundPercentage: 40,
        refundAmount: 8000,
      });
      expect(await preview(3)).toMatchObject({
        refundPercentage: 40,
        refundAmount: 8000,
      });
      expect(await preview(2)).toMatchObject({
        refundPercentage: 0,
        refundAmount: 0,
      });
    });
  });

  describe('HTL-01 hotel profile edits and roles', () => {
    // source: HTL-01 (row 36) "a hotel moderator to edit their hotel's profile (name, address, city
    // and country, ...)"; GEN-12 city must belong to the country (400 = same as on create).
    it('F-t-hotels-9 (HTL-01): the moderator edits address, city and country; a city outside the country is refused', async () => {
      const h = await hotelWithModerator(t);
      const edit = (
        fields: Record<string, string>,
        who: Account = h.moderator,
      ) => who.client.patch(`/api/hotels/${h.hotelId}`, undefined, { fields });
      const shown = async () =>
        (await t.guest().get(`/api/hotels/${h.hotelId}`)).body;
      const changed = await edit({
        address: '9 Rue de Rivoli',
        cityId: 'paris',
        countryCode: 'FR',
      });
      expect(changed.status).toBe(200);
      expect(await shown()).toMatchObject({
        address: '9 Rue de Rivoli',
        cityId: 'paris',
        countryCode: 'FR',
      });
      // Only the country changes: paris is not in EG. Only the city changes: cairo is not in FR.
      expect((await edit({ countryCode: 'EG' })).status).toBe(400);
      expect((await edit({ cityId: 'cairo' })).status).toBe(400);
      expect(
        (await edit({ cityId: 'atlantis', countryCode: 'FR' })).status,
      ).toBe(400);
      expect(await shown()).toMatchObject({
        cityId: 'paris',
        countryCode: 'FR',
      });
    });

    // source: HTL-01 matrix scenario 4 "Airline moderator / user / guest -> denied" (403 / 401 =
    // not in source (Q0), the codes used for roles elsewhere).
    it('F-t-hotels-9 (HTL-01): a user and an airline moderator can neither create nor edit a hotel; a guest is not logged in', async () => {
      const h = await hotelWithModerator(t);
      const airline = await t.airline();
      const airlineModerator = await t.moderator(
        'airline_moderator',
        airline.id,
      );
      const fields = {
        name: 'Nope',
        address: 'A',
        cityId: 'cairo',
        countryCode: 'EG',
        description: 'D',
        starRating: '3',
      };
      for (const who of [user, airlineModerator]) {
        expect(
          (await who.client.post('/api/hotels', undefined, { fields })).status,
        ).toBe(403);
        expect(
          (
            await who.client.patch(`/api/hotels/${h.hotelId}`, undefined, {
              fields: { name: 'Taken' },
            })
          ).status,
        ).toBe(403);
      }
      expect(
        (
          await t.guest().patch(`/api/hotels/${h.hotelId}`, undefined, {
            fields: { name: 'Taken' },
          })
        ).status,
      ).toBe(401);
      expect((await t.guest().get(`/api/hotels/${h.hotelId}`)).body.name).toBe(
        h.name,
      );
    });
  });

  describe('HTL-17 confirmation and failed payment', () => {
    // source: HTL-17 (row 49) "generate a unique booking reference".
    it('F-t-hotels-11 (HTL-17): every confirmed reservation gets its own reference', async () => {
      const h = await hotelWithModerator(t);
      const rooms = [await addRoom(h), await addRoom(h), await addRoom(h)];
      const references: string[] = [];
      for (const room of rooms) {
        const id = await confirmed(user, h, [room.id], 10, 12);
        const reference = (await bookingDetails(user.client, 'hotel', id)).body
          .reference as string;
        expect(reference).toEqual(expect.any(String));
        references.push(reference);
      }
      expect(new Set(references).size).toBe(3);
    });

    // source: HTL-17 matrix scenario 5 "Failed payment -> not Confirmed"; PAY-01 (row 56) "On
    // failure an error is shown and the user may retry until the hold expires".
    it('F-t-hotels-11, F-t-payments-bookings-18 (HTL-17): a declined card leaves the reservation Pending Payment without reference or notification; a retry confirms it', async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h);
      const payer = await t.user('Declined Payer');
      const id = bookingId(await book(payer, h.hotelId, 20, 22, [room.id]));
      const before = (await notifications(payer.client)).length;
      expect((await acceptPolicies(payer.client, 'hotel', id)).status).toBe(
        200,
      );
      const declined = await payer.client.post('/api/payments', {
        bookingType: 'hotel',
        bookingId: id,
        paymentMethodId: 'pm_card_chargeDeclined',
      });
      expect(declined.status).toBe(201);
      expect(declined.body.status).toBe('failed');
      expect(declined.body.failureMessage).toMatch(/declined/i);
      const details = await bookingDetails(payer.client, 'hotel', id);
      expect(details.body.status).toBe('pending_payment');
      expect(details.body.reference).toBeNull();
      expect((await notifications(payer.client)).length).toBe(before);
      // The rooms stay held: nobody else can take them.
      expect((await book(user, h.hotelId, 20, 22, [room.id])).status).toBe(409);

      const retry = await payer.client.post(
        `/api/payments/${declined.body.id}/retry`,
        { paymentMethodId: 'pm_card_visa' },
      );
      expect(retry.status).toBe(201);
      const confirmedBooking = await t.eventually(async () => {
        const res = await bookingDetails(payer.client, 'hotel', id);
        return res.body.status === 'confirmed' ? res.body : undefined;
      }, 'the retried payment to confirm the reservation');
      expect(confirmedBooking.reference).toEqual(expect.any(String));
    });
  });

  describe('HTL-18 holds', () => {
    // source: HTL-18 (row 50) "If any room overlaps a Confirmed reservation ... the whole request is
    // rejected and nothing is held."
    it('F-t-hotels-12 (HTL-18): a request with a room over a Confirmed reservation is refused as a whole and holds nothing', async () => {
      const h = await hotelWithModerator(t);
      const taken = await addRoom(h);
      const free = await addRoom(h);
      const other = await t.user('Earlier Guest');
      await confirmed(other, h, [taken.id], 50, 53);
      const both = await book(user, h.hotelId, 51, 52, [taken.id, free.id]);
      expect(both.status).toBe(409);
      expect(
        await t
          .collection('roomnights')
          .countDocuments({ roomId: t.oid(free.id) }),
      ).toBe(0);
      expect((await book(user, h.hotelId, 51, 52, [free.id])).status).toBe(201);
      // The last reserved night is 52: a stay that only ends on day 50 or starts on day 53 is free.
      expect((await book(user, h.hotelId, 49, 50, [taken.id])).status).toBe(
        201,
      );
      expect((await book(user, h.hotelId, 53, 54, [taken.id])).status).toBe(
        201,
      );
      expect((await book(user, h.hotelId, 52, 54, [taken.id])).status).toBe(
        409,
      );
    });
  });

  describe('HTL-21 cancel refusals', () => {
    // source: HTL-21 (row 52) "cancel their own Confirmed reservation"; matrix scenarios 6 "Non-
    // Confirmed reservation -> rejected" and 7 "Another user's reservation -> rejected". 409 for the
    // state and 404 for another user's reservation are not in source (Q0).
    it('F-t-hotels-13, F-t-payments-bookings-21 (HTL-21): Pending Payment, Expired, Cancelled and Completed reservations cannot be cancelled', async () => {
      const h = await hotelWithModerator(t);
      const rooms = [
        await addRoom(h),
        await addRoom(h),
        await addRoom(h),
        await addRoom(h),
      ];
      const cancel = (id: string, who: Account = user) =>
        who.client.post(`/api/hotel-bookings/${id}/cancel`);
      const status = async (id: string) =>
        (await bookingDetails(user.client, 'hotel', id)).body.status;

      const pending = bookingId(
        await book(user, h.hotelId, 60, 62, [rooms[0].id]),
      );
      expect((await cancel(pending)).status).toBe(409);
      expect(await status(pending)).toBe('pending_payment');

      const gone = await expired(user, h, [rooms[1].id], 60, 62);
      expect((await cancel(gone)).status).toBe(409);
      expect(await status(gone)).toBe('expired');

      const once = await confirmed(user, h, [rooms[2].id], 60, 62);
      expect((await cancel(once)).status).toBe(200);
      expect((await cancel(once)).status).toBe(409);
      expect(await status(once)).toBe('cancelled');

      const past = await completed(user, h, [rooms[3].id]);
      expect((await cancel(past)).status).toBe(409);
      expect(await status(past)).toBe('completed');
    });

    it('F-t-hotels-13, F-t-payments-bookings-21 (HTL-21): another user, a guest and an unknown reservation cannot cancel; the reservation stays Confirmed (Q0 codes)', async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h);
      const id = await confirmed(user, h, [room.id], 60, 62);
      const stranger = await t.user('Stranger');
      expect(
        (await stranger.client.post(`/api/hotel-bookings/${id}/cancel`)).status,
      ).toBe(404);
      expect(
        (await t.guest().post(`/api/hotel-bookings/${id}/cancel`)).status,
      ).toBe(401);
      expect(
        (
          await user.client.post(
            `/api/hotel-bookings/${t.oid('0'.repeat(24)).toString()}/cancel`,
          )
        ).status,
      ).toBe(404);
      expect((await bookingDetails(user.client, 'hotel', id)).body.status).toBe(
        'confirmed',
      );
    });
  });

  describe('HTL-23 review limits', () => {
    // source: HTL-23 (row 54) "one rating (1-5) and an optional review (max 1000 characters) per
    // Completed reservation": 1000 characters pass, 1001 do not, ratings 0, 6 and 1.5 do not (400 =
    // not in source (Q0), the code of every other validation).
    it('F-t-hotels-15 (HTL-23): a review text of exactly 1000 characters is saved, 1001 and a rating of 0, 6 or 1.5 are refused', async () => {
      const h = await hotelWithModerator(t);
      const room = await addRoom(h);
      const id = await completed(user, h, [room.id]);
      const post = (body: unknown) =>
        user.client.post(`/api/hotel-bookings/${id}/review`, body);
      expect((await post({ rating: 4, text: 'x'.repeat(1001) })).status).toBe(
        400,
      );
      expect((await post({ rating: 0 })).status).toBe(400);
      expect((await post({ rating: 6 })).status).toBe(400);
      expect((await post({ rating: 1.5 })).status).toBe(400);
      expect((await post({ text: 'no rating' })).status).toBe(400);
      expect(
        (await bookingDetails(user.client, 'hotel', id)).body.review,
      ).toBeNull();
      const saved = await post({ rating: 4, text: 'x'.repeat(1000) });
      expect(saved.status).toBe(201);
      expect(saved.body.text).toHaveLength(1000);
      expect(saved.body.rating).toBe(4);
    });

    // source: HTL-23 matrix scenario 7 "Review on a reservation that is not Completed (Pending
    // Payment, Confirmed, Expired, Cancelled) is rejected" (409 = not in source (Q0)).
    it('F-t-hotels-15 (HTL-23): a Pending Payment, Expired or Cancelled reservation cannot be reviewed', async () => {
      const h = await hotelWithModerator(t);
      const rooms = [await addRoom(h), await addRoom(h), await addRoom(h)];
      const review = (id: string) =>
        user.client.post(`/api/hotel-bookings/${id}/review`, { rating: 5 });
      const pending = bookingId(
        await book(user, h.hotelId, 70, 72, [rooms[0].id]),
      );
      expect((await review(pending)).status).toBe(409);
      const gone = await expired(user, h, [rooms[1].id], 70, 72);
      expect((await review(gone)).status).toBe(409);
      const cancelled = await confirmed(user, h, [rooms[2].id], 70, 72);
      expect(
        (await user.client.post(`/api/hotel-bookings/${cancelled}/cancel`))
          .status,
      ).toBe(200);
      expect((await review(cancelled)).status).toBe(409);
      expect(
        (await t.guest().get(`/api/hotels/${h.hotelId}/reviews`)).body,
      ).toMatchObject({ total: 0, ratingCount: 0 });
    });

    // source: HTL-23 (row 54) "one rating ... per Completed reservation, regardless of the number
    // of rooms".
    it('F-t-hotels-15 (HTL-23): a reservation with two rooms gets one review and counts once in the average', async () => {
      const h = await hotelWithModerator(t);
      const two = [await addRoom(h), await addRoom(h)];
      const id = await completed(user, h, [two[0].id, two[1].id]);
      const first = await user.client.post(`/api/hotel-bookings/${id}/review`, {
        rating: 4,
      });
      expect(first.status).toBe(201);
      expect(
        (
          await user.client.post(`/api/hotel-bookings/${id}/review`, {
            rating: 2,
          })
        ).status,
      ).toBe(409);
      expect(
        (await t.guest().get(`/api/hotels/${h.hotelId}/reviews`)).body,
      ).toMatchObject({ averageRating: 4, ratingCount: 1, total: 1 });
    });
  });

  describe('HTL-15 / GEN-05 free rooms list', () => {
    // source: GEN-05 "Every list longer than 10 rows is paginated with page size 10"; Q28 ANSWER
    // (01-questions.md:72) GEN-05 applies to list endpoints.
    it('F-t-hotels-18 (Q28): 12 free rooms come as 10 on page 1 and 2 on page 2', async () => {
      const h = await hotelWithModerator(t);
      const created: string[] = [];
      for (let i = 0; i < 12; i++) {
        created.push((await addRoom(h, { roomNumber: `P${i + 10}` })).id);
      }
      const stay = { checkIn: day(30), checkOut: day(32) };
      const get = (page: number) =>
        t.guest().get(`/api/hotels/${h.hotelId}/rooms/available`, {
          query: { ...stay, page },
        });
      const first = await get(1);
      const second = await get(2);
      expect(first.body).toMatchObject({
        page: 1,
        pageSize: 10,
        total: 12,
        totalPages: 2,
      });
      expect(first.body.items).toHaveLength(10);
      expect(second.body).toMatchObject({ page: 2, total: 12, totalPages: 2 });
      expect(second.body.items).toHaveLength(2);
      const listed = [...first.body.items, ...second.body.items].map(
        (r: { id: string }) => r.id,
      );
      expect([...listed].sort()).toEqual([...created].sort());
    });
  });
});
