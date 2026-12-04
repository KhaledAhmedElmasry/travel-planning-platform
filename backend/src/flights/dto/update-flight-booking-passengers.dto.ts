import { ValidationPipe } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsString,
  Length,
  Matches,
  ValidateNested,
} from 'class-validator';
import { globalValidationPipeOptions } from '../../common/pipes/validation.pipe';

// Q21, Q24: the airline moderator edits the passenger names of a booking (a flight booking has no
// contact details). Name rules as when booking (FLT-19, PassengerDto in hold-flight-booking.dto.ts).
export class BookingPassengerNameDto {
  @IsString()
  @Length(1, 100, { message: 'fullName must be 1 to 100 characters' })
  @Matches(/\S/, { message: 'fullName must not be blank' })
  fullName: string;
}

// One name per passenger, in the booking's passenger order (the count is checked against the
// booking by FlightsService.updateBookingPassengers).
export class UpdateFlightBookingPassengersDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => BookingPassengerNameDto)
  passengers: BookingPassengerNameDto[];
}

// Q24: only names may change, so any other field (seats, flights, dates of birth...) is refused
// with 400 instead of being dropped by the global whitelist. The controller declares the body
// without a class type, so the global pipe skips it and this pipe validates it (expectedType).
export const updateFlightBookingPassengersPipe = new ValidationPipe({
  ...globalValidationPipeOptions,
  forbidNonWhitelisted: true,
  expectedType: UpdateFlightBookingPassengersDto,
});
