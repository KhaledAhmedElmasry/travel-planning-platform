// System tests: account rules that need a hotel reservation (ACC-12 deactivation, ACC-02 email
// verification, GEN-01 cancellation notification). Kept in their own file so that the hotel spec
// is not touched. Payments run against Stripe test mode with real webhooks.
// Expected results come from the Excel sheet "Mandatory" / "Bonus" (row in brackets) and the
// project description; the matrix quotes in 01a-mandatory-*.md / 01b-bonus.md.
import { HotelBookingLifecycleService } from '../../src/hotel-bookings/hotel-booking-lifecycle.service';
import { Account, TestApp, day } from '../support/harness';
import {
  HotelSetup,
  addRoom,
  hotelWithModerator,
  notifications,
  payAndConfirm,
} from '../support/scenarios';

describe('Accounts and hotel reservations', () => {
  const t = new TestApp();
  let hotel: HotelSetup;
  let room: { id: string };
  beforeAll(async () => {
    await t.start();
    hotel = await hotelWithModerator(t, { cityId: 'paris', countryCode: 'FR' });
    await hotel.moderator.client.put(`/api/hotels/${hotel.hotelId}/policies`, {
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationTiers: [
        { daysBefore: 14, refundPercentage: 100 },
        { daysBefore: 3, refundPercentage: 40 },
      ],
    });
    room = await addRoom(hotel, { pricePerNight: 10000 });
  });
  afterAll(() => t.stop());

  const book = (account: Account, checkIn: number, checkOut: number) =>
    account.client.post('/api/hotel-bookings', {
      hotelId: hotel.hotelId,
      checkIn: day(checkIn),
      checkOut: day(checkOut),
      rooms: [{ roomId: room.id, adults: 1 }],
    });
  const bookAndPay = async (account: Account, checkIn: number, out: number) => {
    const booking = await book(account, checkIn, out);
    expect(booking.status).toBe(201);
    const { booking: confirmed } = await payAndConfirm(
      t,
      account.client,
      'hotel',
      booking.body.id as string,
    );
    return confirmed as { id: string; reference: string };
  };

  describe('ACC-12 deactivate own account (Mandatory row 11)', () => {
    // source: Mandatory row 11 "Deactivation is blocked while the user has upcoming Confirmed
    // bookings"; matrix scenario 3 (F-t-auth-2). The 409 status is not in source (Q0).
    it('an upcoming Confirmed hotel reservation blocks it; after the cancellation it is allowed', async () => {
      const user = await t.user();
      const booking = await bookAndPay(user, 20, 22);
      const blocked = await user.client.delete('/api/users/me');
      expect(blocked.status).toBe(409);
      expect((await user.client.get('/api/auth/me')).status).toBe(200);
      const cancelled = await user.client.post(
        `/api/hotel-bookings/${booking.id}/cancel`,
      );
      expect(cancelled.status).toBe(200);
      expect((await user.client.delete('/api/users/me')).status).toBe(204);
    });

    // source: Mandatory row 11 says "Confirmed" bookings only, so an unpaid (Pending Payment)
    // reservation does not block (matrix scenario 4 reasoning; status not in source, Q0).
    it('an unpaid Pending Payment hotel reservation does not block it', async () => {
      const user = await t.user();
      expect((await book(user, 25, 27)).status).toBe(201);
      expect((await user.client.delete('/api/users/me')).status).toBe(204);
    });

    // source: Mandatory row 11 "their comments and reviews are shown as "Deleted user"";
    // matrix scenario 9 (F-t-auth-3).
    it('the hotel reviews of a deactivated user show "Deleted user"; the review text stays', async () => {
      const user = await t.user('Review Writer');
      const booking = await bookAndPay(user, 20, 22);
      // The stay is over: Completed (as in the hotel system spec).
      const at = (offset: number) => new Date(`${day(offset)}T00:00:00.000Z`);
      await t
        .collection('hotelbookings')
        .updateOne(
          { _id: t.oid(booking.id) },
          { $set: { checkIn: at(-3), checkOut: at(-1) } },
        );
      await t
        .collection('roomnights')
        .deleteMany({ bookingId: t.oid(booking.id) });
      await t.service(HotelBookingLifecycleService).completeStays();
      const review = await user.client.post(
        `/api/hotel-bookings/${booking.id}/review`,
        { rating: 4, text: 'Quiet and clean' },
      );
      expect(review.status).toBe(201);
      const before = await t
        .guest()
        .get(`/api/hotels/${hotel.hotelId}/reviews`);
      expect(
        before.body.items.find((r: { id: string }) => r.id === review.body.id),
      ).toMatchObject({
        rating: 4,
        text: 'Quiet and clean',
        author: { name: 'Review Writer' },
      });

      expect((await user.client.delete('/api/users/me')).status).toBe(204);
      const after = await t.guest().get(`/api/hotels/${hotel.hotelId}/reviews`);
      const shown = after.body.items.find(
        (r: { id: string }) => r.id === review.body.id,
      );
      expect(shown).toMatchObject({
        rating: 4,
        text: 'Quiet and clean',
        author: { name: 'Deleted user' },
      });
      expect(JSON.stringify(shown)).not.toContain('Review Writer');
    });
  });

  describe('ACC-02 email verification (Bonus row 2)', () => {
    // source: Bonus row 2 "block booking until the email is verified"; matrix scenarios 4 and 5.
    // Switched on for this test only (REQUIRE_EMAIL_VERIFICATION=true, as bonus.system-spec.ts
    // does). The 403 status and message are not in source (Q0).
    it('an unverified user cannot book a hotel; after verification the same booking works', async () => {
      process.env.REQUIRE_EMAIL_VERIFICATION = 'true';
      try {
        const user = await t.user();
        expect((await user.client.get('/api/auth/me')).body.emailVerified).toBe(
          false,
        );
        const blocked = await book(user, 30, 32);
        expect(blocked.status).toBe(403);
        expect(blocked.body.message).toMatch(/verify/i);
        expect(
          await t
            .collection('hotelbookings')
            .countDocuments({ userId: t.oid(user.id) }),
        ).toBe(0);

        await t
          .collection('users')
          .updateOne(
            { _id: t.oid(user.id) },
            { $set: { emailVerified: true } },
          );
        expect((await book(user, 30, 32)).status).toBe(201);
      } finally {
        delete process.env.REQUIRE_EMAIL_VERIFICATION;
      }
    });
  });

  describe('GEN-01 notification for a hotel cancellation by the user (Mandatory row 85)', () => {
    // source: Mandatory row 85 "in-app notifications ... for booking confirmation, cancellation and
    // refund" (matrix scenarios 2 and 3; F-t-auth-7). The wording is not in source (Q0); the amount
    // is: 1 room x 2 nights x 10000 cents, 20 days before check-in = tier 14 days = 100%.
    it('the user is notified of the cancellation and of the refund', async () => {
      const user = await t.user();
      const booking = await bookAndPay(user, 20, 22);
      const cancelled = await user.client.post(
        `/api/hotel-bookings/${booking.id}/cancel`,
      );
      expect(cancelled.status).toBe(200);

      const cancelNote = (await notifications(user.client)).find(
        (n) => n.title === 'Hotel reservation cancelled',
      );
      expect(cancelNote).toBeDefined();
      expect(cancelNote!.message).toContain(
        `Reservation ${booking.reference} (${hotel.name}, ${day(20)} to ${day(22)} (2 nights), 1 room) is cancelled.`,
      );
      expect(cancelNote!.message).toContain('200.00 USD');
      expect(cancelNote!.read).toBe(false);

      const refundNote = await t.eventually(
        async () =>
          (await notifications(user.client)).find(
            (n) => n.title === 'Refund completed',
          ),
        'the refund notification',
      );
      expect(refundNote.message).toBe(
        '200.00 USD for your hotel booking has been refunded to your card.',
      );
    });
  });
});
