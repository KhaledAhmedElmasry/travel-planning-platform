import { ConflictException, NotFoundException } from '@nestjs/common';
import { Connection, Model, Types } from 'mongoose';
import { BookingStatus, CabinClass } from '../common/enums';
import { NotificationsService } from '../notifications/notifications.service';
import { RefundsService } from '../payments/refunds.service';
import { RefundReason, RefundStatus } from '../payments/schemas/refund.schema';
import { FlightBookingLifecycleService } from './flight-booking-lifecycle.service';
import { FlightBooking } from './schemas/flight-booking.schema';
import { SeatInventoryService } from './seat-inventory.service';

// Moderator cancels ONE booking of their airline's flight.
// source: 01-questions.md Q21 ANSWER "moderators (own provider's bookings) can: ... cancel a booking".
// source: Mandatory row 95 GEN-11 "Confirmed -> Cancelled (user or provider cancellation) as the only
//   other transitions" -> only a Confirmed booking can be cancelled.
// source: Mandatory row 58 PAY-03 "provider-initiated cancellations at 100%", "issue a refund through
//   the Stripe Refunds API", "The user receives an in-app notification".
// not in source (Q0): seats returned to inventory (as FLT-25 for a user cancellation and FLT-06),
//   refused after the first flight departed (as FLT-25 "Cancellation after departure is blocked"),
//   404 for a booking that is not on this flight, the notification wording.

const NOW = new Date('2027-03-01T12:00:00Z');
const FLIGHT = new Types.ObjectId();
const RETURN_FLIGHT = new Types.ObjectId();
const USER = new Types.ObjectId();
const BOOKING = new Types.ObjectId();

function booking(overrides: Record<string, unknown> = {}) {
  return {
    _id: BOOKING,
    userId: USER,
    status: BookingStatus.Confirmed,
    reference: 'FB-TEST01',
    totalAmount: 30000,
    currency: 'USD',
    seats: 2,
    pendingRefund: null,
    segments: [
      {
        flightId: FLIGHT,
        flightNumber: 'MS777',
        cabinClass: CabinClass.Economy,
        departureAirport: { code: 'CAI', timeZone: 'Africa/Cairo' },
        arrivalAirport: { code: 'DXB', timeZone: 'Asia/Dubai' },
        departureAt: new Date('2027-03-04T08:00:00Z'),
      },
      {
        flightId: RETURN_FLIGHT,
        flightNumber: 'MS778',
        cabinClass: CabinClass.Business,
        departureAirport: { code: 'DXB', timeZone: 'Asia/Dubai' },
        arrivalAirport: { code: 'CAI', timeZone: 'Africa/Cairo' },
        departureAt: new Date('2027-03-10T08:00:00Z'),
      },
    ],
    ...overrides,
  };
}

function setup(found: ReturnType<typeof booking> | null) {
  const cancelledDoc = found
    ? {
        ...found,
        status: BookingStatus.Cancelled,
        cancelledAt: NOW,
        pendingRefund: {
          refundPercentage: 100,
          tierDaysBefore: null,
          reason: RefundReason.ProviderCancellation,
        },
      }
    : null;
  const bookingModel = {
    findOne: jest.fn().mockResolvedValue(found),
    findOneAndUpdate: jest.fn().mockResolvedValue(cancelledDoc),
    updateOne: jest.fn().mockResolvedValue({}),
  };
  const session = { id: 'session' };
  const connection = {
    transaction: jest.fn(async (fn: (s: unknown) => Promise<void>) =>
      fn(session),
    ),
  };
  const seats = { releaseBooked: jest.fn().mockResolvedValue(undefined) };
  const refund = {
    id: 'r1',
    amount: 30000,
    currency: 'USD',
    refundPercentage: 100,
    reason: RefundReason.ProviderCancellation,
    status: RefundStatus.Pending,
  };
  const refunds = { refundBooking: jest.fn().mockResolvedValue(refund) };
  const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
  const none = undefined as never;
  const service = new FlightBookingLifecycleService(
    bookingModel as unknown as Model<FlightBooking>,
    connection as unknown as Connection,
    none,
    seats as unknown as SeatInventoryService,
    none,
    none,
    refunds as unknown as RefundsService,
    notifications as unknown as NotificationsService,
  );
  return {
    service,
    bookingModel,
    seats,
    refunds,
    notifications,
    session,
    refund,
  };
}

describe('FlightBookingLifecycleService.cancelByAirline (Q21, GEN-11, PAY-03)', () => {
  it('cancels a Confirmed booking of the flight with a 100% provider refund', async () => {
    const t = setup(booking());
    const result = await t.service.cancelByAirline(
      FLIGHT.toString(),
      BOOKING.toString(),
      NOW,
    );
    // Only a booking with a segment on THIS flight is found.
    expect(t.bookingModel.findOne).toHaveBeenCalledWith({
      _id: BOOKING.toString(),
      'segments.flightId': FLIGHT,
    });
    // GEN-11: only from Confirmed; PAY-03: 100%, provider-initiated.
    expect(t.bookingModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: BOOKING.toString(), status: { $in: [BookingStatus.Confirmed] } },
      {
        $set: {
          status: BookingStatus.Cancelled,
          cancelledAt: NOW,
          pendingRefund: {
            refundPercentage: 100,
            tierDaysBefore: null,
            reason: RefundReason.ProviderCancellation,
          },
        },
      },
      { new: true, session: t.session },
    );
    expect(t.refunds.refundBooking).toHaveBeenCalledWith({
      bookingType: 'flight',
      bookingId: BOOKING.toString(),
      refundPercentage: 100,
      reason: RefundReason.ProviderCancellation,
      tierDaysBefore: null,
    });
    expect(result.booking.status).toBe(BookingStatus.Cancelled);
    expect(result.refund).toBe(t.refund);
  });

  it('returns the booked seats of every segment (a round trip as a whole)', async () => {
    const t = setup(booking());
    await t.service.cancelByAirline(FLIGHT.toString(), BOOKING.toString(), NOW);
    expect(t.seats.releaseBooked.mock.calls).toEqual([
      [FLIGHT.toString(), CabinClass.Economy, 2, t.session],
      [RETURN_FLIGHT.toString(), CabinClass.Business, 2, t.session],
    ]);
  });

  it('sends the user one in-app notification with the refund', async () => {
    const t = setup(booking());
    await t.service.cancelByAirline(FLIGHT.toString(), BOOKING.toString(), NOW);
    expect(t.notifications.notify).toHaveBeenCalledTimes(1);
    expect(t.notifications.notify).toHaveBeenCalledWith(
      USER,
      'Flight booking cancelled by the airline',
      'The airline cancelled booking FB-TEST01 (MS777 CAI → DXB, departs 2027-03-04 10:00 (Africa/Cairo); MS778 DXB → CAI, departs 2027-03-10 12:00 (Asia/Dubai)). A refund of 300.00 USD is being processed.',
    );
  });

  it('404 when the booking is not on this flight', async () => {
    const t = setup(null);
    await expect(
      t.service.cancelByAirline(FLIGHT.toString(), BOOKING.toString(), NOW),
    ).rejects.toThrow(
      new NotFoundException('Booking not found on this flight.'),
    );
    expect(t.bookingModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each([
    BookingStatus.PendingPayment,
    BookingStatus.Cancelled,
    BookingStatus.Expired,
    BookingStatus.Completed,
  ])(
    '409 for a %s booking (GEN-11: only Confirmed -> Cancelled)',
    async (status) => {
      const t = setup(booking({ status }));
      await expect(
        t.service.cancelByAirline(FLIGHT.toString(), BOOKING.toString(), NOW),
      ).rejects.toThrow(
        new ConflictException(
          `This booking is ${status}; only a confirmed booking can be cancelled.`,
        ),
      );
      expect(t.bookingModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(t.refunds.refundBooking).not.toHaveBeenCalled();
      expect(t.notifications.notify).not.toHaveBeenCalled();
    },
  );

  it('409 once the first flight has departed (boundary: departure time = now)', async () => {
    const departed = booking();
    departed.segments[0].departureAt = NOW;
    const t = setup(departed);
    await expect(
      t.service.cancelByAirline(FLIGHT.toString(), BOOKING.toString(), NOW),
    ).rejects.toThrow(
      new ConflictException(
        'The flight has already departed; the booking cannot be cancelled.',
      ),
    );
    expect(t.bookingModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('409 when another request cancelled it at the same moment; no refund, no notification', async () => {
    const t = setup(booking());
    t.bookingModel.findOneAndUpdate.mockResolvedValue(null);
    await expect(
      t.service.cancelByAirline(FLIGHT.toString(), BOOKING.toString(), NOW),
    ).rejects.toThrow(
      new ConflictException(
        'This booking is no longer confirmed and cannot be cancelled.',
      ),
    );
    expect(t.refunds.refundBooking).not.toHaveBeenCalled();
    expect(t.notifications.notify).not.toHaveBeenCalled();
  });
});
