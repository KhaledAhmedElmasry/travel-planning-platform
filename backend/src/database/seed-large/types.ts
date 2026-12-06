import { Types } from 'mongoose';

// Shapes shared by the generators of the large seed. Everything here is plain data: no database.

export type Doc = { _id: Types.ObjectId } & Record<string, unknown>;

// collection name -> documents to insert
export type Collections = Record<string, Doc[]>;

export interface Tier {
  daysBefore: number;
  refundPercentage: number;
}

// Official reference data (seed-data CSVs, collections cities / airports / attractions / countries).
export interface ReferenceData {
  cities: Array<{ cityId: string; name: string; countryCode: string }>;
  airports: Array<{
    iataCode: string;
    cityId: string;
    countryCode: string;
    timeZone: string;
  }>;
  attractions: Array<{ attractionId: string; name: string; cityId: string }>;
  countryCurrency: Record<string, string>;
}

export interface UserRef {
  id: Types.ObjectId;
  name: string;
  email: string;
  preferredCurrency: string;
}

// An airline or hotel that already exists because a moderator account points at it. The seed only
// reads it and adds flights / rooms to it.
export interface ExistingAirline {
  id: Types.ObjectId;
  name: string;
  code: string;
  extraBagPrice: number | null;
  maxExtraBagsPerPassenger: number;
  cancellationTiers: Tier[];
}

export interface ExistingHotel {
  id: Types.ObjectId;
  name: string;
  cityId: string;
  countryCode: string;
}

// Read from the users collection (never written).
export interface Owners {
  users: UserRef[];
  admins: UserRef[];
  airlineModerators: Array<{ user: UserRef; airline: ExistingAirline }>;
  hotelModerators: Array<{ user: UserRef; hotel: ExistingHotel }>;
}

// How much one slice holds. The default is "large"; --scale n builds n slices.
export interface Sizes {
  airlines: number;
  flights: number;
  hotels: number;
  rooms: number;
  itineraries: number;
  posts: number;
  comments: number;
  flightBookings: number;
  hotelBookings: number;
  likes: number;
  reports: number;
  favourites: number;
  notifications: number;
  // Flights per existing airline and rooms per existing hotel added by each slice.
  flightsPerExistingAirline: number;
  roomsPerExistingHotel: number;
}

export const LARGE_SIZES: Sizes = {
  airlines: 30,
  flights: 5000,
  hotels: 300,
  rooms: 3000,
  itineraries: 500,
  posts: 1000,
  comments: 3000,
  flightBookings: 1200,
  hotelBookings: 800,
  likes: 6000,
  reports: 150,
  favourites: 1500,
  notifications: 3000,
  flightsPerExistingAirline: 20,
  roomsPerExistingHotel: 10,
};

// What the generators of one slice need.
export interface SliceContext {
  slice: number;
  sizes: Sizes;
  ref: ReferenceData;
  owners: Owners;
  // Start of "today" (UTC). Every date is relative to it.
  today: Date;
  // PLATFORM_CURRENCY: all prices are integer cents of it.
  currency: string;
}

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
export const MINUTE_MS = 60_000;

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}
