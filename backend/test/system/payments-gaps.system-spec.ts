// System tests that close the gaps of the payments / bookings audit (Phase 6, branch 9).
// Stripe is real (test mode), exactly as in flight-booking-payments.system-spec.ts: PaymentIntents
// and Refunds are created in the Stripe test account and the webhook events arrive through the
// Stripe CLI started by test/support/global-setup.ts.
// Expected results come from the Excel sheets "Mandatory" / "Bonus" (row ids in each test name) and
// the project description (sections 6.1, 6.4, 8.3, 8.4, 8.7). Where the sources do not give a value
// (status codes, messages) the test says "not in source (Q0)": Q0 = free choice, consistent.
import { FlightBookingLifecycleService } from '../../src/flight-bookings/flight-booking-lifecycle.service';
import { FlightStatusJob } from '../../src/flights/flight-status.job';
import { Account, TestApp, day } from '../support/harness';
import {
  AirlineSetup,
  acceptPolicies,
  adult,
  airlineWithModerator,
  bookableFlight,
  bookingDetails,
  notifications,
  payAndConfirm,
  seatsRemaining,
} from '../support/scenarios';

describe('Payments, refunds and booking edge cases (audit gaps)', () => {
  const t = new TestApp();
  let airline: AirlineSetup;
  let user: Account;
  let stranger: Account;

  // The same tiers as the main flight booking spec: 30 days 100%, 7 days 50%, 2 days 10%.
  const tiers = [
    { daysBefore: 30, refundPercentage: 100 },
    { daysBefore: 7, refundPercentage: 50 },
    { daysBefore: 2, refundPercentage: 10 },
  ];

  beforeAll(async () => {
    await t.start();
    airline = await airlineWithModerator(t);
    await airline.moderator.client.put(
      `/api/airlines/${airline.airlineId}/cancellation-policy`,
      { tiers },
    );
    await airline.moderator.client.put(
      `/api/airlines/${airline.airlineId}/baggage-policy`,
      { extraBagPrice: 3000, maxExtraBagsPerPassenger: 2 },
    );
    user = await t.user('Gap User');
    stranger = await t.user('Gap Stranger');
  });
  afterAll(() => t.stop());

  const request = (flightId: string, passengers: unknown[] = [adult()]) => ({
    segments: [{ flightId, cabinClass: 'economy' }],
    passengers,
  });
  const hold = (account: Account, flightId: string, passengers?: unknown[]) =>
    account.client.post(
      '/api/flight-bookings/hold',
      request(flightId, passengers),
    );
  const pay = (
    account: Account,
    bookingId: string,
    paymentMethodId = 'pm_card_visa',
  ) =>
    account.client.post('/api/payments', {
      bookingType: 'flight',
      bookingId,
      paymentMethodId,
    });
  /** A Confirmed booking of the shared airline, paid with a test card. */
  const confirmedBooking = async (
    inDays: number,
    options: { price?: number; seats?: number; method?: string } = {},
    owner: Account = user,
  ) => {
    const flight = await bookableFlight(
      airline,
      { inDays },
      { price: options.price ?? 20000, seats: options.seats ?? 5 },
    );
    const booking = (await hold(owner, flight.id)).body;
    const paid = await payAndConfirm(
      t,
      owner.client,
      'flight',
      booking.id as string,
      options.method,
    );
    return { flight, bookingId: booking.id as string, ...paid };
  };
  const NO_SUCH_ID = '000000000000000000000001';
  const guestAccount = () => ({ client: t.guest() }) as Account;

  describe('PAY-01 who may use the payment endpoints (Mandatory row 56, description 8.7)', () => {
    // source: row 56 scenario 11 "Guest cannot pay (actor Registered User)"; status 401: not in source (Q0).
    it('a guest gets 401 on every payment, retry, policy and refund route', async () => {
      const guest = t.guest();
      const calls = [
        guest.post('/api/payments', {
          bookingType: 'flight',
          bookingId: NO_SUCH_ID,
          paymentMethodId: 'pm_card_visa',
        }),
        guest.post(`/api/payments/${NO_SUCH_ID}/retry`, {
          paymentMethodId: 'pm_card_visa',
        }),
        guest.get(`/api/payments/${NO_SUCH_ID}`),
        guest.get(`/api/refunds/${NO_SUCH_ID}`),
        guest.get(`/api/bookings/flight/${NO_SUCH_ID}/policies`),
        guest.post(`/api/bookings/flight/${NO_SUCH_ID}/accept-policies`, {
          accepted: true,
        }),
      ];
      expect((await Promise.all(calls)).map((r) => r.status)).toEqual([
        401, 401, 401, 401, 401, 401,
      ]);
    });

    // source: row 56 "pay for a Pending Payment flight booking" by its owner; scenario 10 "Paying another
    // user's booking is refused"; 6.1 "Users must not access another user's private bookings"; 404: not in source (Q0).
    it("another user cannot pay, read or retry someone else's payment: 404, and nothing changes", async () => {
      const flight = await bookableFlight(airline, { inDays: 45 });
      const booking = (await hold(user, flight.id)).body;
      await acceptPolicies(user.client, 'flight', booking.id);
      const declined = await pay(user, booking.id, 'pm_card_chargeDeclined');
      expect(declined.status).toBe(201);
      expect(declined.body.status).toBe('failed');
      const paymentId = declined.body.id as string;

      expect(
        (await stranger.client.get(`/api/payments/${paymentId}`)).status,
      ).toBe(404);
      const retried = await stranger.client.post(
        `/api/payments/${paymentId}/retry`,
        { paymentMethodId: 'pm_card_visa' },
      );
      expect(retried.status).toBe(404);
      expect((await pay(stranger, booking.id)).status).toBe(404);

      // The payment of the owner is untouched: still failed, one record, the booking still unpaid.
      const own = await user.client.get(`/api/payments/${paymentId}`);
      expect(own.status).toBe(200);
      expect(own.body.status).toBe('failed');
      expect(
        await t
          .collection('payments')
          .countDocuments({ bookingId: t.oid(booking.id as string) }),
      ).toBe(1);
      expect(
        (await bookingDetails(user.client, 'flight', booking.id)).body.status,
      ).toBe('pending_payment');
    });
  });

  describe('PAY-01 only a Pending Payment booking within its hold can be paid (row 56), GEN-11 (row 95)', () => {
    // source: row 56 scenario 9 "Paying a booking that is not Pending Payment (Confirmed, Expired, Cancelled)
    // is refused"; GEN-11 "Pending Payment -> Expired (hold timeout)"; FLT-06 "pending seat holds are released".
    // 409 + message: not in source (Q0). The hold of this booking is still in the future, so only the status
    // check (not the hold-time check) can refuse it.
    it('an Expired booking whose hold time is still in the future cannot be paid: 409 and no payment is created', async () => {
      const mine = await airlineWithModerator(t);
      const flight = await bookableFlight(mine, { inDays: 45 });
      const booking = (await hold(user, flight.id)).body;
      expect(
        (await acceptPolicies(user.client, 'flight', booking.id)).status,
      ).toBe(200);
      // The airline cancels the flight: the pending hold becomes Expired at once, before its 10 minutes end.
      expect(
        (await mine.moderator.client.post(`/api/flights/${flight.id}/cancel`))
          .status,
      ).toBe(200);
      const expired = await bookingDetails(user.client, 'flight', booking.id);
      expect(expired.body.status).toBe('expired');
      const stored = await t
        .collection('flightbookings')
        .findOne({ _id: t.oid(booking.id as string) });
      expect(stored!.holdExpiresAt.getTime()).toBeGreaterThan(Date.now());

      const res = await pay(user, booking.id);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        'This booking is expired, not pending payment.',
      );
      expect(
        await t
          .collection('payments')
          .countDocuments({ bookingId: t.oid(booking.id as string) }),
      ).toBe(0);
    });

    // source: row 56 scenario 9 (Cancelled is refused); GEN-11 "Confirmed -> Cancelled" is final.
    it('a Cancelled booking cannot be paid: 409 and the payment stays what it was', async () => {
      const { bookingId } = await confirmedBooking(40);
      expect(
        (await user.client.post(`/api/flight-bookings/${bookingId}/cancel`))
          .status,
      ).toBe(200);
      const res = await pay(user, bookingId);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        'This booking is cancelled, not pending payment.',
      );
      expect(
        await t
          .collection('payments')
          .countDocuments({ bookingId: t.oid(bookingId) }),
      ).toBe(1);
    });
  });

  describe('PAY-04 one platform currency (Mandatory row 98)', () => {
    // source: row 98 "All flight and hotel prices, payments and refunds shall use a single platform currency".
    // A booking priced in another currency must never be paid: 409 + message not in source (Q0).
    it('a booking that is not priced in the platform currency is refused at payment: 409 and no PaymentIntent', async () => {
      const flight = await bookableFlight(airline, { inDays: 45 });
      const booking = (await hold(user, flight.id)).body;
      expect(booking.currency).toBe('USD');
      await acceptPolicies(user.client, 'flight', booking.id);
      await t
        .collection('flightbookings')
        .updateOne(
          { _id: t.oid(booking.id as string) },
          { $set: { currency: 'EUR' } },
        );
      const res = await pay(user, booking.id);
      expect(res.status).toBe(409);
      expect(res.body.message).toBe(
        'The booking is not priced in the platform currency.',
      );
      expect(
        await t
          .collection('payments')
          .countDocuments({ bookingId: t.oid(booking.id as string) }),
      ).toBe(0);
    });

    // source: row 98 scenario 6 "User preferred currency does not change booking prices" (ITN-18 row:
    // "Booking prices are not converted").
    it('a preferred currency of EUR changes no flight price, booking total, payment or Stripe charge', async () => {
      const flight = await bookableFlight(
        airline,
        { inDays: 45 },
        { price: 20000, seats: 4 },
      );
      const euro = await t.user('Euro Fan');
      const set = await euro.client.patch('/api/users/me', {
        preferredCurrency: 'EUR',
      });
      expect(set.status).toBe(200);

      const details = await euro.client.get(`/api/flights/${flight.id}`);
      expect(details.body.cabins[0].price).toBe(20000);
      const summary = await euro.client.post(
        '/api/flight-bookings',
        request(flight.id, [adult('Euro One')]),
      );
      expect(summary.status).toBe(200);
      expect(summary.body).toMatchObject({
        totalAmount: 20000,
        currency: 'USD',
      });
      const booking = (await hold(euro, flight.id, [adult('Euro One')])).body;
      expect(booking).toMatchObject({ totalAmount: 20000, currency: 'USD' });

      await acceptPolicies(euro.client, 'flight', booking.id);
      const payment = await pay(euro, booking.id);
      expect(payment.status).toBe(201);
      expect(payment.body).toMatchObject({ amount: 20000, currency: 'USD' });
      const intent = await t.stripe.paymentIntents.retrieve(
        payment.body.stripePaymentId as string,
      );
      expect(intent).toMatchObject({ amount: 20000, currency: 'usd' });
    });
  });

  describe('PAY-02 policies belong to the booking owner (Mandatory row 57)', () => {
    // source: row 57 scenario 6 "Accepting/reading policies for another user's booking is refused"; 6.1; 404: not in source (Q0).
    it("another user can neither read nor accept the policies of someone's booking: 404, nothing is stored", async () => {
      const flight = await bookableFlight(airline, { inDays: 45 });
      const booking = (await hold(user, flight.id)).body;
      const path = `/api/bookings/flight/${booking.id}`;
      expect((await stranger.client.get(`${path}/policies`)).status).toBe(404);
      expect(
        (
          await stranger.client.post(`${path}/accept-policies`, {
            accepted: true,
          })
        ).status,
      ).toBe(404);
      const stored = await t
        .collection('flightbookings')
        .findOne({ _id: t.oid(booking.id as string) });
      expect(stored!.policiesAcceptedAt ?? null).toBeNull();
      // The owner can still read and accept.
      expect((await user.client.get(`${path}/policies`)).status).toBe(200);
      expect(
        (await acceptPolicies(user.client, 'flight', booking.id)).status,
      ).toBe(200);
    });

    // source: row 57 scenario 7 lists the invalid `:type` case as UNSPECIFIED; allowed values flight/hotel and
    // the 400 answer: not in source (Q0, Q20 answer: naming detail, consistent + Swagger-documented).
    it('a booking type other than flight or hotel is refused with 400 on both policy routes', async () => {
      for (const type of ['train', 'FLIGHT', 'flights']) {
        const read = await user.client.get(
          `/api/bookings/${type}/${NO_SUCH_ID}/policies`,
        );
        expect([type, read.status, read.body.message]).toEqual([
          type,
          400,
          'type must be "flight" or "hotel"',
        ]);
        const accept = await user.client.post(
          `/api/bookings/${type}/${NO_SUCH_ID}/accept-policies`,
          { accepted: true },
        );
        expect([type, accept.status, accept.body.message]).toEqual([
          type,
          400,
          'type must be "flight" or "hotel"',
        ]);
      }
    });
  });

  describe('PAY-03 refunds (Mandatory row 58)', () => {
    // source: row 58 scenario 8 "Another user cannot view the refund"; 404: not in source (Q0).
    it("another user cannot read someone's refund: 404; the owner can", async () => {
      const { bookingId } = await confirmedBooking(40);
      const cancelled = await user.client.post(
        `/api/flight-bookings/${bookingId}/cancel`,
      );
      expect(cancelled.status).toBe(200);
      const refundId = cancelled.body.refund.id as string;
      expect(
        (await stranger.client.get(`/api/refunds/${refundId}`)).status,
      ).toBe(404);
      const own = await user.client.get(`/api/refunds/${refundId}`);
      expect(own.status).toBe(200);
      expect(own.body).toMatchObject({
        id: refundId,
        bookingId,
        amount: 20000,
      });
    });

    // source: row 58 "show its status (Pending, Refunded, Failed) on the booking details. The user receives an
    // in-app notification"; scenario 5 "Status updates ... to Failed when Stripe reports failure". Stripe test
    // payment method pm_card_refundFail: "The charge succeeds. If you initiate a refund, its status begins as
    // succeeded. After a few minutes, its status transitions to failed and sends a refund.failed event"
    // (docs.stripe.com/testing, "Simulate an asynchronous refund"). The notification texts: not in source (Q0).
    it('when Stripe reports the refund as failed (refund.failed webhook) the booking shows Failed and the user is notified', async () => {
      const { bookingId } = await confirmedBooking(40, {
        method: 'pm_card_refundFail',
      });
      const cancelled = await user.client.post(
        `/api/flight-bookings/${bookingId}/cancel`,
      );
      expect(cancelled.status).toBe(200);
      const refundId = cancelled.body.refund.id as string;

      const failed = await t.eventually(
        async () => {
          const res = await bookingDetails(user.client, 'flight', bookingId);
          return res.body.refund?.status === 'failed'
            ? res.body.refund
            : undefined;
        },
        'the refund.failed webhook to mark the refund Failed',
        600_000,
      );
      expect(failed).toMatchObject({
        id: refundId,
        amount: 20000,
        currency: 'USD',
        status: 'failed',
      });
      expect(typeof failed.failureReason).toBe('string');
      const own = await user.client.get(`/api/refunds/${refundId}`);
      expect(own.body.status).toBe('failed');
      // Stripe itself reports the refund as failed.
      const stripeRefund = await t.stripe.refunds.retrieve(
        failed.stripeRefundId as string,
      );
      expect(stripeRefund.status).toBe('failed');

      const failedNotes = (await notifications(user.client)).filter(
        (n) => n.title === 'Refund failed',
      );
      expect(failedNotes).toHaveLength(1);
      expect(failedNotes[0].message).toBe(
        'The refund of 200.00 USD for your flight booking failed. Please contact support.',
      );
    }, 720_000);
  });

  describe('FLT-12 passenger types by age on the departure date (Mandatory row 26)', () => {
    // source: row 26 "adult (12+), child (2-11) and infant (<2) ... the type is validated against the date of
    // birth (FLT-19)". The age is counted on the local departure date of the first flight.
    const shift = (date: string, years: number, days = 0) => {
      const [y, m, d] = date.split('-').map(Number);
      return new Date(Date.UTC(y - years, m - 1, d + days))
        .toISOString()
        .slice(0, 10);
    };

    it.each([
      // [passenger type, years before the departure date, extra days, accepted]
      ['adult', 12, 0, true], // exactly 12 today: adult
      ['adult', 12, 1, false], // turns 12 tomorrow: 11 today
      ['child', 12, 1, true], // 11, the oldest child
      ['child', 12, 0, false], // exactly 12 today: no longer a child
      ['child', 2, 0, true], // exactly 2 today: the youngest child
      ['child', 2, 1, false], // 1 today
      ['infant', 2, 1, true], // 1, the oldest infant
      ['infant', 2, 0, false], // exactly 2 today: no longer an infant
      ['infant', 0, 0, true], // born on the departure day: age 0, an infant
    ])(
      'a passenger of type %s born %i years and %i day(s) before departure: accepted = %s',
      async (type, years, extraDays, accepted) => {
        let inDays = 45;
        // Avoid a 29 February departure date, which has no same-day date 12 or 2 years earlier.
        while (day(inDays).endsWith('-02-29')) inDays += 1;
        const flight = await bookableFlight(airline, { inDays });
        const departureDate = day(inDays);
        const passenger = {
          type,
          fullName: 'Boundary Passenger',
          dateOfBirth: shift(departureDate, years, extraDays),
          passportNumber: 'BND123',
        };
        const passengers =
          type === 'adult' ? [passenger] : [adult(), passenger];
        const res = await user.client.post(
          '/api/flight-bookings',
          request(flight.id, passengers),
        );
        expect(res.status).toBe(accepted ? 200 : 400);
        if (!accepted) {
          expect(res.body.message).toBe(
            `Passenger type ${type} does not match their age on the departure date.`,
          );
        }
      },
    );
  });

  describe('FLT-12 round trip: one booking, one payment, cancelled as a whole with the outbound tier (row 26, row 34)', () => {
    // source: row 26 "booked as one booking with two segments, one payment and one reference, and cancelled as a
    // whole using the outbound segment's tier"; row 34 (FLT-26) "its seats return to inventory and a refund is
    // created". The return flight is another airline with a generous tier, so using the return tier would
    // give 100% instead of 50%.
    it('cancelling a paid round trip refunds one payment by the outbound airline tier and returns the seats of both flights', async () => {
      const back = await airlineWithModerator(t);
      await back.moderator.client.put(
        `/api/airlines/${back.airlineId}/cancellation-policy`,
        { tiers: [{ daysBefore: 1, refundPercentage: 100 }] },
      );
      const outFlight = await bookableFlight(
        airline,
        { inDays: 10 },
        { price: 20000, seats: 5 },
      );
      const returnFlight = await bookableFlight(
        back,
        { inDays: 12, from: 'RUH', to: 'DXB', arrivalTime: '13:00' },
        { price: 15000, seats: 5 },
      );
      const held = await user.client.post('/api/flight-bookings/hold', {
        segments: [
          { flightId: outFlight.id, cabinClass: 'economy' },
          { flightId: returnFlight.id, cabinClass: 'economy' },
        ],
        passengers: [adult()],
      });
      expect(held.status).toBe(201);
      const bookingId = held.body.id as string;
      const { payment, booking } = await payAndConfirm(
        t,
        user.client,
        'flight',
        bookingId,
      );
      expect(booking.segments).toHaveLength(2);
      expect(booking.totalAmount).toBe(35000);
      expect(payment.amount).toBe(35000);
      expect(await seatsRemaining(t, outFlight.id)).toBe(4);
      expect(await seatsRemaining(t, returnFlight.id)).toBe(4);

      const preview = booking.cancellation;
      expect(preview).toMatchObject({
        cancellable: true,
        refundPercentage: 50,
        tierDaysBefore: 7,
        refundAmount: 17500,
      });
      const cancelled = await user.client.post(
        `/api/flight-bookings/${bookingId}/cancel`,
      );
      expect(cancelled.status).toBe(200);
      expect(cancelled.body.status).toBe('cancelled');
      expect(cancelled.body.refund).toMatchObject({
        amount: 17500,
        currency: 'USD',
        refundPercentage: 50,
        tierDaysBefore: 7,
        reason: 'user_cancellation',
      });
      // Both flights get their seats back; there is no partial cancellation.
      expect(await seatsRemaining(t, outFlight.id)).toBe(5);
      expect(await seatsRemaining(t, returnFlight.id)).toBe(5);
      // One payment, one refund, on that payment, for exactly that amount at Stripe.
      expect(
        await t
          .collection('payments')
          .countDocuments({ bookingId: t.oid(bookingId) }),
      ).toBe(1);
      expect(
        await t
          .collection('refunds')
          .countDocuments({ bookingId: t.oid(bookingId) }),
      ).toBe(1);
      const refund = await t.eventually(async () => {
        const res = await user.client.get(
          `/api/refunds/${cancelled.body.refund.id}`,
        );
        return res.body.status === 'refunded' ? res.body : undefined;
      }, 'the round trip refund to be Refunded');
      expect(
        await t.stripe.refunds.retrieve(refund.stripeRefundId as string),
      ).toMatchObject({
        amount: 17500,
        status: 'succeeded',
        payment_intent: payment.stripePaymentId,
      });
      // The whole booking is cancelled: a second cancel is refused.
      expect(
        (await user.client.post(`/api/flight-bookings/${bookingId}/cancel`))
          .status,
      ).toBe(409);
    });
  });

  describe('FLT-22 round trip hold is all-or-nothing at the atomic step (row 31)', () => {
    // source: row 31 "atomically reserve the requested seats only if enough remain" and (scenario 6) a round
    // trip holds both segments or none. Many users ask for the same last seat of the return flight at the
    // same moment, so the losers pass the early availability check and fail only when the seats are taken in
    // the transaction; the outbound seats they took must be given back.
    it('concurrent round trip holds for the last return seat: one wins and the outbound flight keeps only its seat', async () => {
      const out = await bookableFlight(
        airline,
        {
          inDays: 47,
          from: 'CAI',
          to: 'DXB',
          departureTime: '08:00',
          arrivalTime: '13:00',
        },
        { seats: 20 },
      );
      const back = await bookableFlight(
        airline,
        {
          inDays: 50,
          from: 'DXB',
          to: 'CAI',
          departureTime: '15:00',
          arrivalTime: '17:30',
        },
        { seats: 1 },
      );
      const racers = await Promise.all(
        Array.from({ length: 8 }, () => t.user('Racer')),
      );
      const results = await Promise.all(
        racers.map((racer) =>
          racer.client.post('/api/flight-bookings/hold', {
            segments: [
              { flightId: out.id, cabinClass: 'economy' },
              { flightId: back.id, cabinClass: 'economy' },
            ],
            passengers: [adult('Racer')],
          }),
        ),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 201)).toHaveLength(1);
      expect(statuses.filter((s) => s === 409)).toHaveLength(7);
      const outDoc = await t
        .collection('flights')
        .findOne({ _id: t.oid(out.id) });
      const backDoc = await t
        .collection('flights')
        .findOne({ _id: t.oid(back.id) });
      expect(outDoc!.cabins[0]).toMatchObject({
        total: 20,
        held: 1,
        booked: 0,
      });
      expect(backDoc!.cabins[0]).toMatchObject({
        total: 1,
        held: 1,
        booked: 0,
      });
      expect(await seatsRemaining(t, out.id)).toBe(19);
      expect(
        await t
          .collection('flightbookings')
          .countDocuments({ 'segments.flightId': t.oid(out.id) }),
      ).toBe(1);
    });
  });

  describe('FLT-30 a Departed flight cannot be held (Mandatory row 96)', () => {
    // source: row 96 "A flight becomes Departed once its departure time has passed; only Scheduled flights are
    // searchable, editable or bookable"; 409 + message: not in source (Q0).
    it('a flight marked Departed by the status job is refused with 409 and no seat is held', async () => {
      const flight = await bookableFlight(
        airline,
        { inDays: 45 },
        { seats: 3 },
      );
      await t
        .collection('flights')
        .updateOne(
          { _id: t.oid(flight.id) },
          { $set: { departureAt: new Date(Date.now() - 60_000) } },
        );
      await t.service(FlightStatusJob).markDeparted();
      const stored = await t
        .collection('flights')
        .findOne({ _id: t.oid(flight.id) });
      expect(stored!.status).toBe('departed');
      const res = await hold(user, flight.id);
      expect(res.status).toBe(409);
      expect(stored!.cabins[0]).toMatchObject({ total: 3, held: 0, booked: 0 });
    });

    // source: row 96 "once its departure time has passed" - before the status job has run the flight is
    // still stored as Scheduled, but its time has passed, so it is not bookable.
    it('a flight whose departure time has passed is refused even before the status job marks it', async () => {
      const flight = await bookableFlight(
        airline,
        { inDays: 45 },
        { seats: 3 },
      );
      await t
        .collection('flights')
        .updateOne(
          { _id: t.oid(flight.id) },
          { $set: { departureAt: new Date(Date.now() - 60_000) } },
        );
      const res = await hold(user, flight.id);
      expect(res.status).toBe(409);
      expect(
        (await t.collection('flights').findOne({ _id: t.oid(flight.id) }))!
          .cabins[0],
      ).toMatchObject({ held: 0, booked: 0 });
    });
  });

  describe('FLT-23 the e-ticket (Mandatory row 32)', () => {
    // source: row 32 scenario 8 "E-ticket for another user's booking -> denied (ACC-11)"; 404/409/401 codes and the
    // "only a Confirmed booking" rule (scenario 9 UNSPECIFIED): not in source (Q0).
    it('only the owner of a Confirmed booking gets the e-ticket: guest 401, other user 404, held 409, cancelled 409', async () => {
      const { bookingId } = await confirmedBooking(40);
      const path = (id: string) => `/api/flight-bookings/${id}/e-ticket`;
      expect((await t.guest().get(path(bookingId))).status).toBe(401);
      expect((await stranger.client.get(path(bookingId))).status).toBe(404);
      const own = await user.client.get(path(bookingId));
      expect(own.status).toBe(200);
      expect(own.buffer.subarray(0, 5).toString()).toBe('%PDF-');

      const flight = await bookableFlight(airline, { inDays: 41 });
      const held = (await hold(user, flight.id)).body;
      const pending = await user.client.get(path(held.id));
      expect(pending.status).toBe(409);
      expect(pending.body.message).toBe(
        'This booking is pending_payment; the e-ticket is only available for a confirmed booking.',
      );

      expect(
        (await user.client.post(`/api/flight-bookings/${bookingId}/cancel`))
          .status,
      ).toBe(200);
      const cancelled = await user.client.get(path(bookingId));
      expect(cancelled.status).toBe(409);
      expect(cancelled.body.message).toBe(
        'This booking is cancelled; the e-ticket is only available for a confirmed booking.',
      );
    });
  });

  describe('FLT-27 change flight edge cases (Bonus row 5)', () => {
    const change = (account: Account, bookingId: string, newFlightId: string) =>
      account.client.patch(`/api/flight-bookings/${bookingId}/change-flight`, {
        segment: 'outbound',
        newFlightId,
      });

    // source: Bonus row 5 scenarios 8 "Booking not Confirmed (pending/held, Cancelled) -> rejected", 9 "Another
    // user's booking -> denied", 10 "Guest -> denied"; status codes: not in source (Q0).
    it('guest 401, other user 404, held booking 409, cancelled booking 409, the flight it is already on 400', async () => {
      const { flight, bookingId } = await confirmedBooking(40);
      const target = await bookableFlight(airline, { inDays: 41 });
      expect((await change(guestAccount(), bookingId, target.id)).status).toBe(
        401,
      );
      expect((await change(stranger, bookingId, target.id)).status).toBe(404);
      expect((await change(user, bookingId, flight.id)).status).toBe(400);

      const held = (await hold(user, flight.id)).body;
      const onHeld = await change(user, held.id as string, target.id);
      expect(onHeld.status).toBe(409);
      expect(
        (await bookingDetails(user.client, 'flight', held.id)).body.segments[0]
          .flightId,
      ).toBe(flight.id);

      expect(
        (await user.client.post(`/api/flight-bookings/${bookingId}/cancel`))
          .status,
      ).toBe(200);
      const onCancelled = await change(user, bookingId, target.id);
      expect(onCancelled.status).toBe(409);
      const stored = await t
        .collection('flightbookings')
        .findOne({ _id: t.oid(bookingId) });
      expect(stored!.segments[0].flightId.toString()).toBe(flight.id);
      expect(await seatsRemaining(t, target.id)).toBe(10);
    });

    // source: Bonus row 5 scenario 3 "Same fare -> UNSPECIFIED: behaviour (no payment/refund stated)": the
    // booking moves, no payment and no refund is created: not in source (Q0).
    it('a flight with the same fare moves the booking without any payment or refund', async () => {
      const { flight, bookingId, booking } = await confirmedBooking(40);
      const target = await bookableFlight(
        airline,
        { inDays: 42 },
        { price: 20000 },
      );
      const res = await change(user, bookingId, target.id);
      expect(res.status).toBe(200);
      expect(res.body.segments[0].flightId).toBe(target.id);
      expect(res.body.totalAmount).toBe(booking.totalAmount);
      expect(res.body.fareChange).toMatchObject({ amount: 0 });
      expect(await seatsRemaining(t, flight.id)).toBe(5);
      expect(await seatsRemaining(t, target.id)).toBe(9);
      expect(
        await t
          .collection('payments')
          .countDocuments({ bookingId: t.oid(bookingId) }),
      ).toBe(1);
      expect(
        await t
          .collection('refunds')
          .countDocuments({ bookingId: t.oid(bookingId) }),
      ).toBe(0);
      expect(
        await t
          .collection('fare_change_refunds')
          .countDocuments({ bookingId: t.oid(bookingId) }),
      ).toBe(0);
    });

    // source: Bonus row 5 scenario 12 "Concurrency: two changes racing for the last seats must not oversell"
    // (description 8.4 "concurrent booking requests cannot reserve more seats than the available inventory").
    it('two bookings changing to the last seat of a flight at the same moment: one moves, the other is refused', async () => {
      const second = await t.user('Second Changer');
      const a = await confirmedBooking(40, { seats: 3 });
      const b = await confirmedBooking(41, { seats: 3 }, second);
      const target = await bookableFlight(
        airline,
        { inDays: 43 },
        { price: 20000, seats: 1 },
      );
      const [first, other] = await Promise.all([
        change(user, a.bookingId, target.id),
        change(second, b.bookingId, target.id),
      ]);
      expect([first.status, other.status].sort()).toEqual([200, 409]);
      const targetDoc = await t
        .collection('flights')
        .findOne({ _id: t.oid(target.id) });
      expect(targetDoc!.cabins[0]).toMatchObject({
        total: 1,
        booked: 1,
        held: 0,
      });
      // The loser stays on its own flight with its seat; the winner's old seat is free again.
      const winnerIsA = first.status === 200;
      const winner = winnerIsA ? a : b;
      const loser = winnerIsA ? b : a;
      expect(await seatsRemaining(t, winner.flight.id)).toBe(3);
      expect(await seatsRemaining(t, loser.flight.id)).toBe(2);
      const loserStored = await t
        .collection('flightbookings')
        .findOne({ _id: t.oid(loser.bookingId) });
      expect(loserStored!.segments[0].flightId.toString()).toBe(
        loser.flight.id,
      );
    });
  });

  describe('FLT-28 seat selection edge cases (Bonus row 6)', () => {
    const pick = (account: Account, bookingId: string) =>
      account.client.patch(`/api/flight-bookings/${bookingId}/seat`, {
        passengerIndex: 0,
        seatNumber: '1A',
      });
    const assignments = (bookingId: string) =>
      t
        .collection('flight_seat_assignments')
        .countDocuments({ bookingId: t.oid(bookingId) });

    // source: Bonus row 6 scenario 3 "Guest -> denied"; booking status required is UNSPECIFIED: only a Confirmed
    // booking can get seats, 409 + message: not in source (Q0).
    it('a guest gets 401; a held or a cancelled booking cannot get a seat: 409 and nothing is stored', async () => {
      const flight = await bookableFlight(airline, { inDays: 40 });
      const held = (await hold(user, flight.id)).body;
      expect((await pick(guestAccount(), held.id as string)).status).toBe(401);
      const onHeld = await pick(user, held.id as string);
      expect(onHeld.status).toBe(409);
      expect(onHeld.body.message).toBe(
        'This booking is pending_payment; seats can only be selected for a confirmed booking.',
      );
      expect(await assignments(held.id as string)).toBe(0);

      const { bookingId } = await confirmedBooking(41);
      expect(
        (await user.client.post(`/api/flight-bookings/${bookingId}/cancel`))
          .status,
      ).toBe(200);
      const onCancelled = await pick(user, bookingId);
      expect(onCancelled.status).toBe(409);
      expect(onCancelled.body.message).toBe(
        'This booking is cancelled; seats can only be selected for a confirmed booking.',
      );
      expect(await assignments(bookingId)).toBe(0);
    });
  });

  describe('GEN-11 lifecycle (Mandatory row 95), PAY-01 late payment, Q13 Completed', () => {
    // source: GEN-11 "Pending Payment -> Expired (hold timeout)" with no way back; PAY-01 row 56 "The booking is
    // confirmed only after the backend verifies that the PaymentIntent succeeded" within the hold; 6.4 "Failed or
    // expired payments must leave bookings unconfirmed". What happens to money that arrives late (refund 100%,
    // the notification text) is not in source (Q0, documented in openapi.yaml).
    it('a payment that succeeds after the hold ended does not confirm the booking: it stays unconfirmed, becomes Expired and the money is refunded in full', async () => {
      const flight = await bookableFlight(
        airline,
        { inDays: 45 },
        { seats: 3, price: 20000 },
      );
      const booking = (await hold(user, flight.id)).body;
      await acceptPolicies(user.client, 'flight', booking.id);
      // The PaymentIntent is created inside the hold, but not yet paid (no card sent).
      const created = await user.client.post('/api/payments', {
        bookingType: 'flight',
        bookingId: booking.id,
      });
      expect(created.status).toBe(201);
      expect(created.body.status).toBe('pending');
      // The ten minutes pass and then the card is charged at Stripe (Stripe Elements would do the same).
      await t
        .collection('flightbookings')
        .updateOne(
          { _id: t.oid(booking.id as string) },
          { $set: { holdExpiresAt: new Date(Date.now() - 1000) } },
        );
      await t.stripe.paymentIntents.confirm(
        created.body.stripePaymentId as string,
        {
          payment_method: 'pm_card_visa',
        },
      );

      // Waits for the end of the late payment: either the refund (right) or a confirmed booking (wrong).
      const outcome = await t.eventually(async () => {
        const row = await t
          .collection('refunds')
          .findOne({ bookingId: t.oid(booking.id as string) });
        const details = await bookingDetails(user.client, 'flight', booking.id);
        return row?.status === 'refunded' || details.body.status === 'confirmed'
          ? { refund: row, status: details.body.status as string }
          : undefined;
      }, 'the late payment to be refunded');
      expect(outcome.status).not.toBe('confirmed');
      const refund = outcome.refund!;
      expect(refund).toMatchObject({
        amount: 20000,
        refundPercentage: 100,
        reason: 'hold_expired',
      });
      const stripeRefund = await t.stripe.refunds.retrieve(
        refund.stripeRefundId as string,
      );
      expect(stripeRefund).toMatchObject({
        amount: 20000,
        status: 'succeeded',
        payment_intent: created.body.stripePaymentId,
      });
      // Not confirmed: no reference, no booked seat.
      const afterPayment = await bookingDetails(
        user.client,
        'flight',
        booking.id,
      );
      expect(afterPayment.body.status).not.toBe('confirmed');
      expect(afterPayment.body.reference).toBeNull();
      // The hold job then expires it and the seat is free.
      await t.service(FlightBookingLifecycleService).expireHolds();
      const expired = await bookingDetails(user.client, 'flight', booking.id);
      expect(expired.body.status).toBe('expired');
      expect(expired.body.reference).toBeNull();
      expect(await seatsRemaining(t, flight.id)).toBe(3);
      expect(
        (await t.collection('flights').findOne({ _id: t.oid(flight.id) }))!
          .cabins[0],
      ).toMatchObject({ booked: 0, held: 0 });
      // The user is told why (text: not in source, Q0).
      expect(
        (await notifications(user.client)).some(
          (n) =>
            n.title === 'Late payment refunded' &&
            n.message.includes('200.00 USD'),
        ),
      ).toBe(true);
    });

    // source: Q13 answer "a Confirmed flight booking becomes Completed once its (last) flight has departed/arrived";
    // the exact trigger: Q0 (flight-booking-lifecycle.service.ts completeDeparted).
    it('a round trip becomes Completed only when its last flight has departed, not after the outbound flight', async () => {
      const out = await bookableFlight(airline, {
        inDays: 40,
        from: 'DXB',
        to: 'RUH',
      });
      const back = await bookableFlight(airline, {
        inDays: 43,
        from: 'RUH',
        to: 'DXB',
        arrivalTime: '13:00',
      });
      const held = await user.client.post('/api/flight-bookings/hold', {
        segments: [
          { flightId: out.id, cabinClass: 'economy' },
          { flightId: back.id, cabinClass: 'economy' },
        ],
        passengers: [adult()],
      });
      expect(held.status).toBe(201);
      const id = held.body.id as string;
      await payAndConfirm(t, user.client, 'flight', id);
      const setDeparture = (segment: number) =>
        t.collection('flightbookings').updateOne(
          { _id: t.oid(id) },
          {
            $set: {
              [`segments.${segment}.departureAt`]: new Date(Date.now() - 1000),
            },
          },
        );
      const statusNow = async () =>
        (await bookingDetails(user.client, 'flight', id)).body.status;

      await setDeparture(0);
      await t.service(FlightBookingLifecycleService).completeDeparted();
      expect(await statusNow()).toBe('confirmed');
      await setDeparture(1);
      await t.service(FlightBookingLifecycleService).completeDeparted();
      expect(await statusNow()).toBe('completed');
    });
  });
});
