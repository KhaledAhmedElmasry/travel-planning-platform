import { ConfigService } from '@nestjs/config';
import { Connection, Types } from 'mongoose';
import Stripe from 'stripe';
import { BookingType } from '../common/enums';
import { NotificationsService } from '../notifications/notifications.service';
import { FareChangeRefund, FareChangeService } from './fare-change.service';
import { RefundStatus } from './schemas/refund.schema';

// FLT-27 (Bonus row 5) + PAY-03 (Mandatory row 58), Q30 answer: a refund caused by a flight
// change is tracked with its real Stripe status (Pending, Refunded, Failed) and shown on the
// booking. Stripe and MongoDB are faked (external boundaries).

const BOOKING_ID = new Types.ObjectId('665f1c2a9b1e8a0012345602');
const USER_ID = new Types.ObjectId('665f1c2a9b1e8a0012345601');
// Stripe's refund status for a refund still on its way: same text as RefundStatus.Pending.
const STRIPE_PENDING = RefundStatus.Pending as Stripe.Refund['status'];

function owedRefund(fields: Partial<FareChangeRefund> = {}): FareChangeRefund {
  return {
    _id: new Types.ObjectId('665f1c2a9b1e8a0012345603'),
    changeId: 'change-1',
    bookingType: BookingType.Flight,
    bookingId: BOOKING_ID,
    userId: USER_ID,
    kind: 'difference',
    paymentIntentId: 'pi_1',
    amount: 10000,
    currency: 'USD',
    state: RefundStatus.Pending,
    attempts: 0,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-01T10:00:00Z'),
    ...fields,
  };
}

describe('FareChangeService refunds (FLT-27, PAY-03, Q30)', () => {
  let service: FareChangeService;
  let collection: {
    find: jest.Mock;
    findOne: jest.Mock;
    updateOne: jest.Mock;
    insertOne: jest.Mock;
  };
  let found: FareChangeRefund[];
  let stripe: { refunds: { create: jest.Mock; retrieve: jest.Mock } };
  let notifications: { notify: jest.Mock };

  beforeEach(() => {
    found = [];
    const cursor: { toArray: jest.Mock; limit: jest.Mock; sort: jest.Mock } = {
      toArray: jest.fn(() => Promise.resolve(found)),
      limit: jest.fn((): unknown => cursor),
      sort: jest.fn((): unknown => cursor),
    };
    collection = {
      find: jest.fn(() => cursor),
      findOne: jest.fn().mockResolvedValue(null),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      insertOne: jest.fn().mockResolvedValue(undefined),
    };
    stripe = { refunds: { create: jest.fn(), retrieve: jest.fn() } };
    notifications = { notify: jest.fn().mockResolvedValue(undefined) };
    const connection = { collection: () => collection };
    service = new FareChangeService(
      stripe as unknown as Stripe,
      {} as ConfigService,
      connection as unknown as Connection,
      notifications as unknown as NotificationsService,
    );
  });

  // The filter and update of the n-th updateOne call.
  const updateCall = (n: number) =>
    collection.updateOne.mock.calls[n] as [
      Record<string, unknown>,
      { $set: Record<string, unknown> },
    ];
  // The fields written to the refund record by the first updateOne call.
  const firstSet = () => updateCall(0)[1].$set;

  it('keeps the refund Pending while Stripe still reports it as not finished - PAY-03 statuses, Q30 real Stripe status', async () => {
    found = [owedRefund()];
    stripe.refunds.create.mockResolvedValue({
      id: 're_1',
      status: STRIPE_PENDING,
    });

    await service.processChange('change-1');

    expect(firstSet()).toMatchObject({
      state: RefundStatus.Pending,
      stripeRefundId: 're_1',
    });
  });
  it('does not send again a refund Stripe already has (its status then comes from the webhook) - Q30 real Stripe status', async () => {
    found = [
      owedRefund({ state: RefundStatus.Failed, stripeRefundId: 're_1' }),
    ];

    await service.processChange('change-1');
    await service.retryPending();

    expect(stripe.refunds.create).toHaveBeenCalledTimes(0);
  });
  it('takes a later failure from the Stripe webhook: the refund becomes Failed with the reason - PAY-03 Failed, Q30 refund webhooks', async () => {
    collection.findOne.mockResolvedValue(
      owedRefund({ state: RefundStatus.Refunded, stripeRefundId: 're_1' }),
    );
    // Events can arrive out of order: the current state is read from Stripe.
    stripe.refunds.retrieve.mockResolvedValue({
      id: 're_1',
      status: 'failed',
      failure_reason: 'expired_or_canceled_card',
    });

    await service.onStripeRefundEvent({
      id: 're_1',
      metadata: { purpose: 'fare_change' },
    } as unknown as Stripe.Refund);

    expect(collection.findOne).toHaveBeenCalledWith({ stripeRefundId: 're_1' });
    expect(updateCall(0)[0]).toEqual({
      _id: new Types.ObjectId('665f1c2a9b1e8a0012345603'),
    });
    expect(firstSet()).toMatchObject({
      state: RefundStatus.Failed,
      failureReason: 'expired_or_canceled_card',
    });
  });
  it('notifies the user once when Stripe reports the refund failed - PAY-03 "The user receives an in-app notification", GEN-01', async () => {
    collection.findOne.mockResolvedValue(
      owedRefund({ state: RefundStatus.Refunded, stripeRefundId: 're_1' }),
    );
    stripe.refunds.retrieve.mockResolvedValue({
      id: 're_1',
      status: 'failed',
      failure_reason: 'expired_or_canceled_card',
    });

    await service.onStripeRefundEvent({ id: 're_1' } as Stripe.Refund);

    // Same title and text as a cancellation refund (refunds.service.ts, not in source - Q0).
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledWith(
      USER_ID,
      'Refund failed',
      'The refund of 100.00 USD for your flight booking failed. Please contact support.',
    );
  });
  it('does not notify a second time when the same final status is reported again - GEN-01 one notification per event', async () => {
    collection.findOne.mockResolvedValue(
      owedRefund({ stripeRefundId: 're_1', notified: [RefundStatus.Failed] }),
    );
    stripe.refunds.retrieve.mockResolvedValue({
      id: 're_1',
      status: 'failed',
      failure_reason: 'expired_or_canceled_card',
    });
    // The status update matches; the notification claim does not (already notified).
    collection.updateOne
      .mockResolvedValueOnce({ modifiedCount: 1 })
      .mockResolvedValueOnce({ modifiedCount: 0 });

    await service.onStripeRefundEvent({ id: 're_1' } as Stripe.Refund);

    expect(updateCall(1)).toEqual([
      {
        _id: new Types.ObjectId('665f1c2a9b1e8a0012345603'),
        notified: { $ne: RefundStatus.Failed },
      },
      { $addToSet: { notified: RefundStatus.Failed } },
    ]);
    expect(notifications.notify).toHaveBeenCalledTimes(0);
  });

  it('a refund Stripe reports succeeded at once is Refunded and the user is told - PAY-03 Refunded + notification', async () => {
    found = [owedRefund()];
    stripe.refunds.create.mockResolvedValue({
      id: 're_2',
      status: 'succeeded',
    });

    await service.processChange('change-1');

    expect(firstSet()).toMatchObject({
      state: RefundStatus.Refunded,
      stripeRefundId: 're_2',
    });
    expect(notifications.notify).toHaveBeenCalledWith(
      USER_ID,
      'Refund completed',
      '100.00 USD for your flight booking has been refunded to your card.',
    );
  });

  it('lists the refunds of a booking for its details, without the voided ones - PAY-03 "show its status ... on the booking details", Q30', async () => {
    found = [
      owedRefund({
        stripeRefundId: 're_1',
        state: RefundStatus.Failed,
        failureReason: 'expired_or_canceled_card',
      }),
    ];

    const refunds = await service.findForBooking(
      BookingType.Flight,
      BOOKING_ID.toString(),
    );

    expect(collection.find).toHaveBeenCalledWith({
      bookingType: BookingType.Flight,
      bookingId: BOOKING_ID,
      state: { $ne: 'void' },
    });
    expect(refunds).toEqual([
      {
        id: '665f1c2a9b1e8a0012345603',
        kind: 'difference',
        amount: 10000,
        currency: 'USD',
        status: RefundStatus.Failed,
        failureReason: 'expired_or_canceled_card',
        createdAt: new Date('2026-12-01T10:00:00Z'),
        updatedAt: new Date('2026-12-01T10:00:00Z'),
      },
    ]);
  });
});
