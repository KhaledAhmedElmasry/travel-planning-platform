import { formatMoney } from './format-money';
import type { RefundResponse } from './refunds.service';
import { RefundStatus } from './schemas/refund.schema';

// GEN-01: an in-app notification, passed to NotificationsService.notify(userId, title, message).
export interface NotificationText {
  title: string;
  message: string;
}

// The refund part of a cancellation message (PAY-03); null = 0% tier, nothing refunded.
export function refundSentence(refund: RefundResponse | null): string {
  if (!refund) return 'No refund is due under the cancellation policy.';
  const amount = formatMoney(refund.amount, refund.currency);
  return refund.status === RefundStatus.Refunded
    ? `${amount} has been refunded.`
    : `A refund of ${amount} is being processed.`;
}

// GEN-01, PAY-03: the message when a refund reaches refunded or failed (cancellation refunds and
// the refunds of a flight change, FLT-27 / Q30).
export function refundOutcomeText(
  status: RefundStatus.Refunded | RefundStatus.Failed,
  amountCents: number,
  currency: string,
  bookingType: string,
): NotificationText {
  const amount = formatMoney(amountCents, currency);
  return status === RefundStatus.Refunded
    ? {
        title: 'Refund completed',
        message: `${amount} for your ${bookingType} booking has been refunded to your card.`,
      }
    : {
        title: 'Refund failed',
        message: `The refund of ${amount} for your ${bookingType} booking failed. Please contact support.`,
      };
}
