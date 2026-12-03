import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection, Types } from 'mongoose';
import Stripe from 'stripe';
import { BookingType } from '../common/enums';
import { NotificationsService } from '../notifications/notifications.service';
import { platformCurrency } from './platform-currency';
import { refundOutcomeText } from './notification-text';
import { statusFromStripe } from './refunds.service';
import { RefundStatus } from './schemas/refund.schema';
import { STRIPE_CLIENT } from './stripe.provider';

// Area: Payments & Refunds
// FLT-27 (bonus): the money side of changing a flight of a Confirmed booking.
//
// The rest of the payments code relies on ONE PaymentIntent per booking and ONE refund per
// payment (a cancellation refunds a percentage of that payment). A fare change keeps that true:
//   - a HIGHER fare: the new total is charged on a NEW PaymentIntent (confirmed at once with the
//     user's payment method), the booking's payment record is switched to it, and the old
//     PaymentIntent is refunded in full. The user's net cost is the fare difference.
//   - a LOWER fare: the difference is refunded on the same PaymentIntent and the payment
//     record's amount is reduced by it.
// So after any change `payments.amount` is again exactly what the booking's cancellation refund
// is calculated on.
//
// Every Stripe refund caused by a change is first written to the `fare_change_refunds`
// collection INSIDE the same database transaction that changes the booking, then sent to Stripe
// and retried every minute until it works (the same idea as the owed refunds of cancellations).
// If the charge succeeded but the change could not be saved, the new charge is refunded the same
// way (kind 'compensation').

export type FareChangeRefundKind = 'old_intent' | 'difference' | 'compensation';
export type FareChangeRefundState = 'pending' | 'refunded' | 'failed' | 'void';

export interface FareChangeRefund {
  _id: Types.ObjectId;
  changeId: string;
  bookingType: BookingType;
  bookingId: Types.ObjectId;
  userId: Types.ObjectId;
  kind: FareChangeRefundKind;
  paymentIntentId: string;
  amount: number;
  currency: string;
  state: FareChangeRefundState;
  stripeRefundId?: string;
  failureReason?: string;
  // GEN-01: final statuses the user was already notified about (see notifyFinalStatus).
  notified?: string[];
  attempts: number;
  createdAt: Date;
  updatedAt: Date;
}

// GET /api/flight-bookings/:id `fareChangeRefunds` (PAY-03, Q30).
export interface FareChangeRefundResponse {
  id: string;
  kind: FareChangeRefundKind;
  amount: number;
  currency: string;
  status: RefundStatus;
  failureReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const COLLECTION = 'fare_change_refunds';
const MAX_ATTEMPTS = 20;

@Injectable()
export class FareChangeService {
  private readonly logger = new Logger(FareChangeService.name);

  constructor(
    @Inject(STRIPE_CLIENT) private readonly stripe: Stripe,
    private readonly config: ConfigService,
    @InjectConnection() private readonly connection: Connection,
    private readonly notifications: NotificationsService,
  ) {}

  private owed() {
    return this.connection.collection<FareChangeRefund>(COLLECTION);
  }

  // Charges `amount` (cents) on a new PaymentIntent with the given payment method, confirmed
  // immediately. Resolves only when Stripe says it succeeded; nothing is charged otherwise.
  async charge(input: {
    bookingType: BookingType;
    bookingId: string;
    userId: string;
    amount: number;
    paymentMethodId: string;
    changeId: string;
  }): Promise<{ paymentIntentId: string }> {
    const currency = platformCurrency(this.config);
    let intent: Stripe.PaymentIntent;
    try {
      intent = await this.stripe.paymentIntents.create(
        {
          amount: input.amount,
          currency: currency.toLowerCase(),
          payment_method: input.paymentMethodId,
          confirm: true,
          // Cards only, no redirects: the payment must finish in this request.
          automatic_payment_methods: {
            enabled: true,
            allow_redirects: 'never',
          },
          metadata: {
            purpose: 'fare_change',
            changeId: input.changeId,
            bookingType: input.bookingType,
            bookingId: input.bookingId,
            userId: input.userId,
          },
        },
        { idempotencyKey: `fare-change-charge-${input.changeId}` },
      );
    } catch (error) {
      throw this.toHttpError(error);
    }
    if (intent.status !== 'succeeded') {
      try {
        await this.stripe.paymentIntents.cancel(intent.id);
      } catch {
        // Already final: nothing was charged by an unfinished intent.
      }
      throw new HttpException(
        'The payment of the fare difference was not completed. Use a card that does not need extra authentication.',
        402,
      );
    }
    return { paymentIntentId: intent.id };
  }

  // Writes a refund that is owed because of a change. Call it with the transaction session so it
  // exists if and only if the change was saved.
  async owe(
    input: Omit<
      FareChangeRefund,
      '_id' | 'state' | 'attempts' | 'createdAt' | 'updatedAt'
    >,
    session?: ClientSession,
  ): Promise<void> {
    const now = new Date();
    await this.owed().insertOne(
      {
        _id: new Types.ObjectId(),
        ...input,
        state: 'pending',
        attempts: 0,
        createdAt: now,
        updatedAt: now,
      },
      { session },
    );
  }

  // The change was saved, so its 'compensation' refund (of the new charge) is not needed.
  async voidCompensation(
    changeId: string,
    session?: ClientSession,
  ): Promise<void> {
    await this.owed().updateOne(
      { changeId, kind: 'compensation', state: 'pending' },
      { $set: { state: 'void', updatedAt: new Date() } },
      { session },
    );
  }

  // Sends the refunds of one change that Stripe does not have yet (errors are kept for the retry job).
  async processChange(changeId: string): Promise<void> {
    const pending = await this.owed()
      .find({
        changeId,
        state: { $in: ['pending', 'failed'] },
        stripeRefundId: { $exists: false },
      })
      .toArray();
    for (const refund of pending) await this.send(refund);
  }

  // Webhook events refund.created / refund.updated / refund.failed of a fare-change refund
  // (PAY-03, Q30). Like RefundsService: events can arrive out of order, so the current state is
  // read from Stripe instead of trusting the event.
  async onStripeRefundEvent(eventRefund: Stripe.Refund): Promise<void> {
    const recordId = eventRefund.metadata?.fareChangeRefundId;
    const refund =
      (await this.owed().findOne({ stripeRefundId: eventRefund.id })) ??
      (recordId && Types.ObjectId.isValid(recordId)
        ? await this.owed().findOne({ _id: new Types.ObjectId(recordId) })
        : null);
    if (!refund) {
      this.logger.warn(
        `Ignoring Stripe refund ${eventRefund.id}: no fare change refund record.`,
      );
      return;
    }
    const current = await this.stripe.refunds.retrieve(eventRefund.id);
    await this.saveStripeStatus(refund, current);
  }

  // PAY-03, Q30: the refunds of a flight change, shown on the booking details.
  // A voided record was never owed (the change was saved, so its charge was kept).
  async findForBooking(
    bookingType: BookingType,
    bookingId: string,
  ): Promise<FareChangeRefundResponse[]> {
    if (!Types.ObjectId.isValid(bookingId)) return [];
    const rows = await this.owed()
      .find({
        bookingType,
        bookingId: new Types.ObjectId(bookingId),
        state: { $ne: 'void' },
      })
      .sort({ createdAt: 1 })
      .toArray();
    return rows.map((r) => ({
      id: r._id.toString(),
      kind: r.kind,
      amount: r.amount,
      currency: r.currency,
      status: r.state as RefundStatus,
      failureReason: r.failureReason ?? null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async retryPending(): Promise<number> {
    const due = await this.owed()
      .find({
        state: { $in: ['pending', 'failed'] },
        stripeRefundId: { $exists: false },
        attempts: { $lt: MAX_ATTEMPTS },
        updatedAt: { $lt: new Date(Date.now() - 20 * 1000) },
      })
      .limit(50)
      .toArray();
    for (const refund of due) await this.send(refund);
    return due.length;
  }

  private async send(refund: FareChangeRefund): Promise<void> {
    // Stripe already has it: sending it again would only replay Stripe's first reply. Its later
    // status comes from the refund webhook (onStripeRefundEvent).
    if (refund.stripeRefundId) return;
    try {
      const stripeRefund = await this.stripe.refunds.create(
        {
          payment_intent: refund.paymentIntentId,
          amount: refund.amount,
          metadata: {
            purpose: 'fare_change',
            changeId: refund.changeId,
            kind: refund.kind,
            bookingId: refund.bookingId.toString(),
            // Finds the record when the webhook arrives before the reply is saved.
            fareChangeRefundId: refund._id.toString(),
          },
        },
        { idempotencyKey: `fare-change-refund-${refund._id.toString()}` },
      );
      await this.saveStripeStatus(refund, stripeRefund, { attempts: 1 });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'The refund failed.';
      this.logger.error(
        `Fare change refund ${refund._id.toString()} (${refund.kind}) failed: ${message}`,
      );
      await this.owed().updateOne(
        { _id: refund._id },
        {
          $set: {
            state: 'failed',
            failureReason: message,
            updatedAt: new Date(),
          },
          $inc: { attempts: 1 },
        },
      );
    }
  }

  // PAY-03, Q30: the status Stripe reports, not "refunded" just because Stripe accepted it.
  private async saveStripeStatus(
    refund: FareChangeRefund,
    stripeRefund: Stripe.Refund,
    inc?: { attempts: number },
  ): Promise<void> {
    const { status, failureReason } = statusFromStripe(stripeRefund);
    await this.owed().updateOne(
      { _id: refund._id },
      {
        $set: {
          state: status,
          stripeRefundId: stripeRefund.id,
          updatedAt: new Date(),
          ...(failureReason ? { failureReason } : {}),
        },
        ...(failureReason ? {} : { $unset: { failureReason: '' } }),
        ...(inc ? { $inc: inc } : {}),
      },
    );
    await this.notifyFinalStatus(refund, status);
  }

  // PAY-03, GEN-01: one notification when the refund reaches refunded or failed, whichever of the
  // Stripe reply and the webhook saw it first (same idea as claimNotification for cancellations).
  private async notifyFinalStatus(
    refund: FareChangeRefund,
    status: RefundStatus,
  ): Promise<void> {
    if (status !== RefundStatus.Refunded && status !== RefundStatus.Failed)
      return;
    const claimed = await this.owed().updateOne(
      { _id: refund._id, notified: { $ne: status } },
      { $addToSet: { notified: status } },
    );
    if (claimed.modifiedCount !== 1) return;
    const { title, message } = refundOutcomeText(
      status,
      refund.amount,
      refund.currency,
      refund.bookingType,
    );
    await this.notifications.notify(refund.userId, title, message);
  }

  private toHttpError(error: unknown): Error {
    if (error instanceof Stripe.errors.StripeCardError) {
      return new HttpException(`Your card was declined: ${error.message}`, 402);
    }
    if (error instanceof Stripe.errors.StripeInvalidRequestError) {
      return new BadRequestException(error.message);
    }
    if (error instanceof Stripe.errors.StripeError) {
      this.logger.error(`Stripe error: ${error.message}`);
      return new BadGatewayException(
        'The payment provider is not available. Try again later.',
      );
    }
    return error instanceof Error ? error : new Error(String(error));
  }
}
