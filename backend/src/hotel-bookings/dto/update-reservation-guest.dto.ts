import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PHONE_PATTERN } from '../../users/dto/update-profile.dto';

// Area: Hotels & Rooms (hotel moderator's reservations)
// Used by: PATCH /api/hotels/:id/reservations/:reservationId (body), openapi.yaml
// "UpdateReservationGuestRequest"
// Requirements: HTL-22 + Q21 (edit booking details) + Q24 (names/contact only: no dates, rooms
// or status). Send only the fields to change; any other field is refused with 400 by the
// controller. Same rules as the account's name, email and phone (ACC-01, ACC-09), not in
// source (Q0).

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const trimAndLowercase = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class UpdateReservationGuestDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'Guest name must be text' })
  @IsNotEmpty({ message: 'Guest name cannot be empty' })
  @MaxLength(100, { message: 'Guest name must be at most 100 characters' })
  guestName?: string;

  @IsOptional()
  @Transform(trimAndLowercase)
  @IsEmail({}, { message: 'Enter a valid email address' })
  guestEmail?: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'Phone number must be text' })
  @Matches(PHONE_PATTERN, {
    message:
      'Phone number must be 7 to 20 characters: digits, spaces, ( ) and -, optionally starting with +',
  })
  guestPhone?: string;
}
