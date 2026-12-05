// System tests that close gaps of flights.system-spec.ts (Phase 6 audit, branch test/FLT-flights-system).
// Expected results come from the sheet "Mandatory" of docs/requirements/Final_ SP1_Reviewed_Requirements
// UPDATED.xlsx (row in brackets) and from 01-questions.md Q12. Status codes the sources do not name
// are labelled "not in source (Q0)".
import { FlightBookingLifecycleService } from '../../src/flight-bookings/flight-booking-lifecycle.service';
import { FlightStatusJob } from '../../src/flights/flight-status.job';
import { PNG, TestApp, day } from '../support/harness';
import {
  AirlineSetup,
  addCabin,
  adult,
  airlineWithModerator,
  bookableFlight,
  createFlight,
} from '../support/scenarios';

describe('Flights: audit gaps', () => {
  const t = new TestApp();
  let airline: AirlineSetup;
  beforeAll(async () => {
    await t.start();
    airline = await airlineWithModerator(t);
  });
  afterAll(() => t.stop());

  const search = (query: Record<string, string | number | undefined>) =>
    t.guest().get('/api/flights/search', { query });

  // Makes a flight Departed the way production does: its departure time passes, the job runs.
  const depart = async (flightId: string) => {
    await t
      .collection('flights')
      .updateOne(
        { _id: t.oid(flightId) },
        { $set: { departureAt: new Date(Date.now() - 60_000) } },
      );
    await t.service(FlightStatusJob).markDeparted();
  };

  describe('FLT-01 airline profile (Mandatory row 17)', () => {
    // F-t-flights-1
    it('an admin creates an airline with a free code: exactly 201, name, code and logo stored', async () => {
      const used = new Set(
        (await t.collection('airlines').distinct('code')) as string[],
      );
      const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      let code = '';
      for (const a of letters)
        for (const b of letters) {
          if (!code && !used.has(`Z${a}${b}`)) code = `Z${a}${b}`;
        }
      const admin = await t.admin();
      const created = await admin.post('/api/airlines', undefined, {
        fields: { name: 'Nile Air', code },
        files: [
          {
            field: 'logo',
            content: PNG,
            filename: 'logo.png',
            contentType: 'image/png',
          },
        ],
      });
      expect(created.status).toBe(201);
      expect(created.body.name).toBe('Nile Air');
      expect(created.body.code).toBe(code);
      expect(created.body.logoUrl).toMatch(/^\/uploads\/.+\.png$/);
      const file = await t.guest().get(created.body.logoUrl);
      expect(file.status).toBe(200);
      expect(file.buffer.equals(PNG)).toBe(true);
    });

    // F-t-flights-2. Row 17: only the airline moderator edits (scenario 5: admin edit UNSPECIFIED
    // in the row; the sources give the edit to the moderator only, so it is refused).
    it('a registered user, a hotel moderator and the admin cannot edit an airline; the airline is unchanged', async () => {
      const mine = await airlineWithModerator(t);
      const before = (await t.guest().get(`/api/airlines/${mine.airlineId}`))
        .body;
      const hotel = await t.hotel();
      const hotelMod = await t.moderator('hotel_moderator', hotel.id);
      const user = await t.user('Airline Editor');
      const admin = await t.admin();
      const edit = (client: { patch: any }) =>
        client.patch(`/api/airlines/${mine.airlineId}`, undefined, {
          fields: { name: 'Hijacked' },
        });
      expect((await edit(user.client)).status).toBe(403);
      expect((await edit(hotelMod.client)).status).toBe(403);
      expect((await edit(admin)).status).toBe(403);
      expect((await edit(t.guest())).status).toBe(401);
      const after = (await t.guest().get(`/api/airlines/${mine.airlineId}`))
        .body;
      expect(after.name).toBe(before.name);
    });
  });

  describe('FLT-03 create a flight (Mandatory row 19)', () => {
    // F-t-flights-3. Row 19: "a duplicate flight number for the same airline on the same
    // departure date" is rejected, so another airline may use the number.
    it('the same flight number on the same date for ANOTHER airline is created', async () => {
      const first = await createFlight(airline, { inDays: 91 });
      const other = await airlineWithModerator(t);
      const res = await other.moderator.client.post('/api/flights', {
        flightNumber: first.flightNumber,
        departureAirport: 'DXB',
        arrivalAirport: 'RUH',
        departureLocal: `${day(91)}T10:00`,
        arrivalLocal: `${day(91)}T11:00`,
      });
      expect(res.status).toBe(201);
      expect(res.body.flightNumber).toBe(first.flightNumber);
      expect(res.body.airlineId).toBe(other.airlineId);
      // and the first airline still cannot repeat it (409 is the code of the existing duplicate test).
      const again = await airline.moderator.client.post('/api/flights', {
        flightNumber: first.flightNumber,
        departureAirport: 'DXB',
        arrivalAirport: 'RUH',
        departureLocal: `${day(91)}T14:00`,
        arrivalLocal: `${day(91)}T15:00`,
      });
      expect(again.status).toBe(409);
    });

    // F-t-flights-4. Row 19: "an arrival not after departure (compared in UTC)".
    // DXB is UTC+4 and HND UTC+9 all year: 10:00 DXB = 06:00 UTC; 11:00 HND = 02:00 UTC.
    it('an arrival whose local clock is later but whose UTC time is earlier (west to east) is rejected', async () => {
      const res = await airline.moderator.client.post('/api/flights', {
        flightNumber: `${airline.code}801`,
        departureAirport: 'DXB',
        arrivalAirport: 'HND',
        departureLocal: `${day(92)}T10:00`,
        arrivalLocal: `${day(92)}T11:00`,
      });
      expect(res.status).toBe(400);
      // 15:00 HND = 06:00 UTC = the departure moment: still not after it.
      const same = await airline.moderator.client.post('/api/flights', {
        flightNumber: `${airline.code}801`,
        departureAirport: 'DXB',
        arrivalAirport: 'HND',
        departureLocal: `${day(92)}T10:00`,
        arrivalLocal: `${day(92)}T15:00`,
      });
      expect(same.status).toBe(400);
      // 15:01 HND = 06:01 UTC: after it.
      const after = await airline.moderator.client.post('/api/flights', {
        flightNumber: `${airline.code}801`,
        departureAirport: 'DXB',
        arrivalAirport: 'HND',
        departureLocal: `${day(92)}T10:00`,
        arrivalLocal: `${day(92)}T15:01`,
      });
      expect(after.status).toBe(201);
      expect(after.body.durationMinutes).toBe(1);
    });
  });

  describe('FLT-05 edit a flight (Mandatory row 21), Q12, FLT-30 (row 96)', () => {
    // F-t-flights-5. Q12 ANSWER (2026-12-02): "Editable until booked": airports editable while the
    // flight has no booking. Row 21: "Airports cannot be changed once the flight has any booking."
    it('Q12: the airports can be changed while the flight has no booking', async () => {
      const flight = await createFlight(airline, { inDays: 93 });
      const res = await airline.moderator.client.patch(
        `/api/flights/${flight.id}`,
        {
          departureAirport: 'CAI',
          arrivalAirport: 'FRA',
          departureLocal: `${day(93)}T10:00`,
          arrivalLocal: `${day(93)}T14:00`,
        },
      );
      expect(res.status).toBe(200);
      const details = await t.guest().get(`/api/flights/${flight.id}`);
      expect(details.body.departureAirport.iataCode).toBe('CAI');
      expect(details.body.arrivalAirport.iataCode).toBe('FRA');
    });

    // The locked side of the same rule is in flight-booking-payments.system-spec.ts (FLT-05 test).
    // Here: a held (unpaid) booking also counts as "any booking" and locks them (row 21).
    it('Q12: the airports cannot be changed once the flight has a booking', async () => {
      const flight = await bookableFlight(airline, { inDays: 94 });
      const user = await t.user('Airport Lock Booker');
      const held = await user.client.post('/api/flight-bookings/hold', {
        segments: [{ flightId: flight.id, cabinClass: 'economy' }],
        passengers: [adult()],
      });
      expect(held.status).toBe(201);
      const res = await airline.moderator.client.patch(
        `/api/flights/${flight.id}`,
        { arrivalAirport: 'CAI' },
      );
      expect(res.status).toBe(409);
      const details = await t.guest().get(`/api/flights/${flight.id}`);
      expect(details.body.arrivalAirport.iataCode).toBe('RUH');
    });

    // not in source (Q0): row 21 says "any booking" without naming statuses; the current rule counts
    // every status, so an Expired booking (no seat held any more) still locks the airports.
    it('not in source (Q0): an Expired booking, which holds no seat, still locks the airports', async () => {
      const flight = await bookableFlight(airline, { inDays: 102 });
      const user = await t.user('Expired Lock Booker');
      const held = await user.client.post('/api/flight-bookings/hold', {
        segments: [{ flightId: flight.id, cabinClass: 'economy' }],
        passengers: [adult()],
      });
      expect(held.status).toBe(201);
      await t
        .collection('flightbookings')
        .updateOne(
          { _id: t.oid(held.body.id as string) },
          { $set: { holdExpiresAt: new Date(Date.now() - 1000) } },
        );
      await t.service(FlightBookingLifecycleService).expireHolds();
      const stored = await t.collection('flightbookings').findOne({
        _id: t.oid(held.body.id as string),
      });
      expect(stored!.status).toBe('expired');
      const res = await airline.moderator.client.patch(
        `/api/flights/${flight.id}`,
        { arrivalAirport: 'CAI' },
      );
      expect(res.status).toBe(409);
    });

    // F-t-flights-6. Row 96: "only Scheduled flights are searchable, editable or bookable."
    // The status code is not in source (Q0): 409, as for a Cancelled flight in flights.system-spec.ts.
    it('FLT-30: a Departed flight cannot be edited: times, airports, cabin price and a new cabin are refused', async () => {
      const flight = await createFlight(airline, { inDays: 95 });
      const cabinId = (await addCabin(airline, flight.id)).cabins[0]
        .id as string;
      await depart(flight.id);
      const stored = await t
        .collection('flights')
        .findOne({ _id: t.oid(flight.id) });
      expect(stored!.status).toBe('departed');
      const c = airline.moderator.client;
      const patchFlight = await c.patch(`/api/flights/${flight.id}`, {
        departureLocal: `${day(96)}T12:00`,
        arrivalLocal: `${day(96)}T13:30`,
      });
      expect(patchFlight.status).toBe(409);
      const airports = await c.patch(`/api/flights/${flight.id}`, {
        arrivalAirport: 'CAI',
      });
      expect(airports.status).toBe(409);
      const price = await c.patch(
        `/api/flights/${flight.id}/cabins/${cabinId}`,
        { price: 25000 },
      );
      expect(price.status).toBe(409);
      const newCabin = await c.post(`/api/flights/${flight.id}/cabins`, {
        cabinClass: 'business',
        seats: 4,
        price: 90000,
        freeBags: 2,
        maxBagWeightKg: 32,
      });
      expect(newCabin.status).toBe(409);
      const after = await t
        .collection('flights')
        .findOne({ _id: t.oid(flight.id) });
      expect(after!.cabins).toHaveLength(1);
      expect(after!.cabins[0].price).toBe(20000);
    });

    // F-t-flights-15. Row 96: only Scheduled flights are bookable. Status code: not in source (Q0), 409
    // as for a Cancelled flight in flight-booking-payments.system-spec.ts.
    it('FLT-30: a seat hold on a Departed flight is refused and holds no seat', async () => {
      const flight = await bookableFlight(
        airline,
        { inDays: 97 },
        { seats: 5 },
      );
      await depart(flight.id);
      const user = await t.user('Departed Booker');
      const res = await user.client.post('/api/flight-bookings/hold', {
        segments: [{ flightId: flight.id, cabinClass: 'economy' }],
        passengers: [adult()],
      });
      expect(res.status).toBe(409);
      const doc = await t
        .collection('flights')
        .findOne({ _id: t.oid(flight.id) });
      expect(doc!.cabins[0]).toMatchObject({ booked: 0, held: 0 });
    });
  });

  describe('FLT-09 cancellation policy (Mandatory row 24)', () => {
    // F-t-flights-7. Row 24 scenario 8 / section 6.1: a moderator manages only the assigned provider.
    it("another airline's moderator cannot replace the cancellation tiers; the tiers stay as they were", async () => {
      const mine = await airlineWithModerator(t);
      const own = await mine.moderator.client.put(
        `/api/airlines/${mine.airlineId}/cancellation-policy`,
        { tiers: [{ daysBefore: 30, refundPercentage: 100 }] },
      );
      expect(own.status).toBe(200);
      const foreign = await airline.moderator.client.put(
        `/api/airlines/${mine.airlineId}/cancellation-policy`,
        { tiers: [{ daysBefore: 1, refundPercentage: 0 }] },
      );
      expect(foreign.status).toBe(403);
      const user = await t.user('Policy Editor');
      const asUser = await user.client.put(
        `/api/airlines/${mine.airlineId}/cancellation-policy`,
        { tiers: [{ daysBefore: 1, refundPercentage: 0 }] },
      );
      expect(asUser.status).toBe(403);
      const flight = await createFlight(mine, { inDays: 101 });
      const shown = await t.guest().get(`/api/flights/${flight.id}`);
      expect(
        (shown.body.cancellationPolicy.tiers as any[]).map((x) => [
          x.daysBefore,
          x.refundPercentage,
        ]),
      ).toEqual([[30, 100]]);
    });
  });

  describe('FLT-11 search (Mandatory row 25)', () => {
    // F-t-flights-8. Row 25: "available seats (total - booked - held) are sufficient".
    it('held seats reduce the availability in the search results', async () => {
      const flight = await bookableFlight(
        airline,
        { inDays: 98 },
        { seats: 3, price: 30000 },
      );
      const query = {
        origin: 'DXB',
        destination: 'RUH',
        departureDate: day(98),
      };
      const cabinOf = async (adults?: number) => {
        const res = await search({ ...query, adults });
        const found = (res.body.items as any[]).find((f) => f.id === flight.id);
        return found?.cabins[0].availableSeats as number | undefined;
      };
      expect(await cabinOf(3)).toBe(3);
      const user = await t.user('Search Holder');
      const held = await user.client.post('/api/flight-bookings/hold', {
        segments: [{ flightId: flight.id, cabinClass: 'economy' }],
        passengers: [adult('Held One'), adult('Held Two')],
      });
      expect(held.status).toBe(201);
      // 3 - 0 booked - 2 held = 1 left: enough for one passenger, not for two or three.
      expect(await cabinOf(1)).toBe(1);
      expect(await cabinOf(2)).toBeUndefined();
      expect(await cabinOf(3)).toBeUndefined();
    });

    // F-t-flights-9. Row 25: "a guest or registered user"; scenario 2: registered user, same result.
    it('a registered user gets the same results as a guest', async () => {
      const flight = await bookableFlight(
        airline,
        { inDays: 99 },
        { seats: 4, price: 12345 },
      );
      const query = {
        origin: 'DXB',
        destination: 'RUH',
        departureDate: day(99),
      };
      const user = await t.user('Searching User');
      const asUser = await user.client.get('/api/flights/search', { query });
      const asGuest = await search(query);
      expect(asUser.status).toBe(200);
      const found = (asUser.body.items as any[]).find(
        (f) => f.id === flight.id,
      );
      expect(found.flightNumber).toBe(flight.flightNumber);
      expect(found.cabins[0]).toMatchObject({
        cabinClass: 'economy',
        price: 12345,
        availableSeats: 4,
      });
      expect(asUser.body.items).toEqual(asGuest.body.items);
      expect(asUser.body.total).toBe(asGuest.body.total);
      // "no flights found" also for a registered user.
      const none = await user.client.get('/api/flights/search', {
        query: { origin: 'JFK', destination: 'CDG', departureDate: day(99) },
      });
      expect(none.status).toBe(200);
      expect(none.body.items).toEqual([]);
      expect(none.body.message).toMatch(/no flights found/i);
    });
  });

  describe('FLT-15 sorting (Mandatory row 27)', () => {
    // F-t-flights-12. Row 27: "sort results by price, duration or departure time". The three flights
    // have a different order by duration and by departure time. LHR and CDG change to summer time on
    // the same night, so CDG local = LHR local + 1 h on the day of the flights.
    it('the duration order differs from the departure-time order and each sort uses its own field', async () => {
      const mine = await airlineWithModerator(t);
      const mk = (departureTime: string, arrivalTime: string) =>
        bookableFlight(mine, {
          from: 'LHR',
          to: 'CDG',
          inDays: 100,
          departureTime,
          arrivalTime,
        });
      const long = await mk('06:00', '10:00'); // 3 h
      const short = await mk('12:00', '14:00'); // 1 h
      const mid = await mk('18:00', '21:00'); // 2 h
      expect(long.durationMinutes).toBe(180);
      expect(short.durationMinutes).toBe(60);
      expect(mid.durationMinutes).toBe(120);
      const ids = async (query: Record<string, string>) =>
        (
          (
            await search({
              origin: 'LHR',
              destination: 'CDG',
              departureDate: day(100),
              ...query,
            })
          ).body.items as any[]
        ).map((f) => f.id);
      expect(await ids({ sortBy: 'duration' })).toEqual([
        short.id,
        mid.id,
        long.id,
      ]);
      expect(await ids({ sortBy: 'duration', sortOrder: 'desc' })).toEqual([
        long.id,
        mid.id,
        short.id,
      ]);
      expect(await ids({ sortBy: 'departure_time' })).toEqual([
        long.id,
        short.id,
        mid.id,
      ]);
      expect(
        await ids({ sortBy: 'departure_time', sortOrder: 'desc' }),
      ).toEqual([mid.id, short.id, long.id]);
    });
  });
});
