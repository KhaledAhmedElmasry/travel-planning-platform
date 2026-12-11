import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ParseObjectIdPipe } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import { CurrentUser, RequireVerifiedEmail } from '../common/decorators';
import { JwtAuthGuard } from '../common/guards/auth.guard';
import type { AuthUser } from '../common/interfaces';
import { RegisteredUserGuard } from '../payments/registered-user.guard';
import { BookingType } from '../common/enums';
import { CreateHotelBookingDto } from './dto/create-hotel-booking.dto';
import { ListHotelBookingsQueryDto } from './dto/list-hotel-bookings-query.dto';
import {
  CancelledHotelBookingResponse,
  HotelBookingLifecycleService,
} from './hotel-booking-lifecycle.service';
import {
  HotelBookingResponse,
  HotelBookingsService,
} from './hotel-bookings.service';
import { PaymentsService } from '../payments/payments.service';
import { RefundsService } from '../payments/refunds.service';
import { HotelsService } from '../hotels/hotels.service';
import { ReviewsService } from '../reviews/reviews.service';

// Area: Payments, Holds & Booking Engine (book + hold, cancel) and Search & My Bookings (list,
// details)
// Requirements: HTL-16, HTL-17, HTL-18, HTL-20, HTL-21, GEN-11
// Endpoints to implement (PDF section 8):
//   POST /api/hotel-bookings               HTL-16, HTL-18   done
//   GET  /api/hotel-bookings               HTL-20           done
//   GET  /api/hotel-bookings/:id           HTL-20, HTL-23   done (with the user's own review)
//   POST /api/hotel-bookings/:id/cancel    HTL-21           done
// Notes:
//   The reservation details (GET /api/hotel-bookings/:id) show the refund the user would get before
//   they cancel (HTL-21: "after viewing the refund computed from the hotel's tiers on the full
//   total"); there is no separate refund-preview endpoint: use HotelBookingLifecycleService
//   .previewCancellation(booking) (the same function cancel uses).
//   Users see only their own reservations (ACC-11). Group the list as Upcoming / Past / Cancelled (HTL-20);
//   Upcoming = upcomingHotelListFilter() in hotel-bookings.service.ts (GEN-11 + held reservations).
//   All selected rooms are held together or not at all (HTL-18, PDF section 6.3).
//   HTL-17 (confirmation) has no endpoint: the Stripe webhook confirms the reservation.
//
//   Book and cancel need a login (401, JwtAuthGuard) and the role `user` (403 for admins
//   and moderators, RegisteredUserGuard); the services also check that the booking is the user's
//   own (404 otherwise, ACC-11).
// DONE (Area 3, GEN-02 / GEN-13): the global ValidationPipe is registered in main.ts.
@Controller('hotel-bookings')
export class HotelBookingsController {
  constructor(
    private readonly hotelBookingsService: HotelBookingsService,
    private readonly lifecycle: HotelBookingLifecycleService,
    private readonly refunds: RefundsService,
    private readonly hotels: HotelsService,
    private readonly payments: PaymentsService,
    private readonly reviews: ReviewsService,
  ) {}

  // HTL-16, HTL-18: book one or more rooms and hold them for 10 minutes (pending_payment).
  @Post()
  @UseGuards(JwtAuthGuard, RegisteredUserGuard)
  @RequireVerifiedEmail() // ACC-02 (bonus): booking needs a verified email
  book(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateHotelBookingDto,
  ): Promise<HotelBookingResponse> {
    return this.hotelBookingsService.book(user.id, dto);
  }

  // HTL-20: list only the authenticated user's reservations.
  @Get()
  @UseGuards(JwtAuthGuard, RegisteredUserGuard)
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListHotelBookingsQueryDto,
  ) {
    return this.hotelBookingsService.listOwned(user.id, query);
  }

  // HTL-20: full details, including refund and cancellation preview; HTL-23: the user's own
  // review of this reservation (or null), so the details page can offer edit / delete.
  @Get(':id')
  @UseGuards(JwtAuthGuard, RegisteredUserGuard)
  async details(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) bookingId: Types.ObjectId,
  ) {
    const id = String(bookingId);
    const booking = await this.hotelBookingsService.findOwned(user.id, id);
    const [payment, refund, cancellation, policies, review] = await Promise.all(
      [
        this.payments.findPaymentForBooking(BookingType.Hotel, id),
        this.refunds.findRefundForBooking(BookingType.Hotel, id),
        this.lifecycle.previewCancellation(booking),
        this.hotels.getBookingPolicies(booking.hotelId.toString()),
        this.reviews.findForReservation(id, user.id),
      ],
    );
    const response = this.hotelBookingsService.toResponse(booking);
    return {
      ...response,
      hotel: {
        ...response.hotel,
        checkInTime: policies?.checkInTime ?? null,
        checkOutTime: policies?.checkOutTime ?? null,
      },
      payment,
      refund,
      cancellation,
      review,
    };
  }

  // HTL-21: cancel a confirmed reservation before check-in; returns it with its refund.
  @Post(':id/cancel')
  @UseGuards(JwtAuthGuard, RegisteredUserGuard)
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseObjectIdPipe) id: Types.ObjectId,
  ): Promise<CancelledHotelBookingResponse> {
    return this.lifecycle.cancel(user.id, String(id));
  }
}
