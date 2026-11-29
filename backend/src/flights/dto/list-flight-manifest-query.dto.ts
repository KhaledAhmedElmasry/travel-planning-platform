import { IsIn, IsOptional } from 'class-validator';
import { BookingStatus } from '../../common/enums';
import { PaginationQueryDto } from '../../common/dto';

// Area: Search & My Bookings
// Used by: GET /api/flights/:id/bookings (query)
// Requirement: FLT-29

// The bookings the list shows. Confirmed bookings become Completed after departure (GEN-11).
export const FLIGHT_MANIFEST_STATUSES = [
  BookingStatus.Confirmed,
  BookingStatus.Completed,
  BookingStatus.Cancelled,
] as const;

export class ListFlightManifestQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(FLIGHT_MANIFEST_STATUSES)
  status?: (typeof FLIGHT_MANIFEST_STATUSES)[number];
}
