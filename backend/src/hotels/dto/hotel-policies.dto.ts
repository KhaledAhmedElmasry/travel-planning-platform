import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

// PUT /api/hotels/:id/policies (HTL-09, HTL-10)

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CancellationTierDto {
  // Days before check-in, an integer >= 0, unique within the policy.
  @IsInt()
  @Min(0)
  daysBefore: number;

  // Refund percentage, a whole number from 0 to 100 (Khaled 2026-12-04, as for the airline tiers).
  @IsInt({ message: 'refundPercentage must be a whole number' })
  @Min(0)
  @Max(100)
  refundPercentage: number;
}

export class HotelPoliciesDto {
  @Matches(TIME_PATTERN, {
    message: 'checkInTime must be HH:mm between 00:00 and 23:59, e.g. 14:00',
  })
  checkInTime: string;

  @Matches(TIME_PATTERN, {
    message: 'checkOutTime must be HH:mm between 00:00 and 23:59, e.g. 12:00',
  })
  checkOutTime: string;

  // Replaces all the tiers, at most 20 like the airline tiers (Khaled 2026-12-06). An empty list means no refund for any cancellation.
  @IsArray()
  @ArrayMaxSize(20, { message: 'tiers must have at most 20 tiers' })
  @ValidateNested({ each: true })
  @Type(() => CancellationTierDto)
  cancellationTiers: CancellationTierDto[];
}
