import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ParseObjectIdPipe } from '@nestjs/mongoose';
import type { Request } from 'express';
import { CurrentUser, Roles } from '../common/decorators';
import { Role } from '../common/enums';
import { JwtAuthGuard } from '../common/guards/auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import type { AuthUser } from '../common/interfaces';
import { HotelsService } from '../hotels/hotels.service';
import { UpdateReservationGuestDto } from './dto/update-reservation-guest.dto';
import {
  CancelledHotelBookingResponse,
  HotelBookingLifecycleService,
} from './hotel-booking-lifecycle.service';
import { disallowedGuestFields, GUEST_FIELDS } from './moderator-reservations';

// Area: Hotels & Rooms (hotel moderator's reservations)
// Requirements: HTL-22 + Q21 ANSWER (moderators of their own provider: export the list, cancel a
// booking, edit booking details), Q24 ANSWER (edit = names/contact only), GEN-11 (provider
// cancellation), PAY-03 (provider-initiated cancellation refunded at 100%).
// Endpoints (not in PDF section 8; added by decision Q21, documented in openapi.yaml):
//   GET   /api/hotels/:id/reservations/export                  CSV (Confirmed + Completed)
//   PATCH /api/hotels/:id/reservations/:reservationId          guest name / email / phone
//   POST  /api/hotels/:id/reservations/:reservationId/cancel   hotel cancels, 100% refund
// The list itself (GET /api/hotels/:id/reservations) stays in HotelsController. Same guards as
// the list: login (401) and the hotel_moderator role (403); the services check that the hotel is
// the moderator's own (403) and that the reservation is one of this hotel's (404).
// Here and not in HotelsController: the cancellation needs HotelBookingLifecycleService, and this
// module already imports HotelsModule (the other way round would be a circle).
@Controller('hotels/:id/reservations')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.HotelModerator)
export class HotelReservationsController {
  constructor(
    private readonly hotels: HotelsService,
    private readonly lifecycle: HotelBookingLifecycleService,
  ) {}

  @Get('export')
  async export(
    @Param('id', ParseObjectIdPipe) id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<StreamableFile> {
    const csv = await this.hotels.exportReservations(String(id), user);
    return new StreamableFile(Buffer.from(csv, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: `attachment; filename="reservations-${String(id)}.csv"`,
    });
  }

  @Patch(':reservationId')
  updateGuest(
    @Param('id', ParseObjectIdPipe) id: string,
    @Param('reservationId', ParseObjectIdPipe) reservationId: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateReservationGuestDto,
    @Req() request: Request,
  ) {
    // Q24: the ValidationPipe would only strip other fields; refuse them so dates, rooms or the
    // status are never silently ignored. request.body is the body as sent.
    const refused = disallowedGuestFields(request.body);
    if (refused.length > 0) {
      throw new BadRequestException(
        `Only the guest name and contact can be changed (${GUEST_FIELDS.join(', ')}). Not allowed: ${refused.join(', ')}.`,
      );
    }
    return this.hotels.updateReservationGuest(
      String(id),
      user,
      String(reservationId),
      dto,
    );
  }

  @Post(':reservationId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('id', ParseObjectIdPipe) id: string,
    @Param('reservationId', ParseObjectIdPipe) reservationId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<CancelledHotelBookingResponse> {
    return this.lifecycle.cancelByHotel(
      String(id),
      user,
      String(reservationId),
    );
  }
}
