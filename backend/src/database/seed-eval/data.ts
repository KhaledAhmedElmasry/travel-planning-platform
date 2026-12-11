// The rows of the final-evaluation "Seed List" (SP1_Final_Evaluation_Student_Pack.xlsx), as data.
// Every amount is in EGP: flight and hotel prices in integer piastres (cents, PAY-04), itinerary
// budgets in pounds (decimals, as the API takes them). Day numbers are days after the evaluation
// date D. Every account uses the eval. prefix, so the seed can find (and the reset can remove) it.

export const EMAIL_DOMAIN = '@yallaway.local';
export const EVAL_PREFIX = 'eval.';
export const emailOf = (handle: string) =>
  `${EVAL_PREFIX}${handle}${EMAIL_DOMAIN}`;

// AL1 and H1: 7 days = 100%, 3 days = 50%, 1 day = 20% (also used for every other provider).
export const TIERS = [
  { daysBefore: 7, refundPercentage: 100 },
  { daysBefore: 3, refundPercentage: 50 },
  { daysBefore: 1, refundPercentage: 20 },
];

// Travellers: U1-U7 from the Seed List, t01-t10 extra travellers so that the 11 Luxor posts
// (P4-P14) and the 11 reviews (RV1) come from different people.
export const TRAVELLERS: { key: string; name: string; role: string }[] = [
  { key: 'u1', name: 'Mona Hassan', role: 'U1 traveler (main)' },
  { key: 'u2', name: 'Karim Adel', role: 'U2 traveler (second)' },
  { key: 'u3', name: 'Sara Nabil', role: 'U3 suspended traveler' },
  { key: 'u4', name: 'Youssef Samir', role: 'U4 locked traveler' },
  { key: 'u5', name: 'Laila Fathy', role: 'U5 disposable traveler' },
  { key: 'u6', name: 'Omar Tarek', role: 'U6 traveler for suspension' },
  { key: 'u7', name: 'Nour Ali', role: 'U7 traveler for admin reset' },
  { key: 't01', name: 'Hana Mostafa', role: 'traveler (posts, reviews)' },
  { key: 't02', name: 'Ali Mahmoud', role: 'traveler (posts, reviews)' },
  { key: 't03', name: 'Dina Kamal', role: 'traveler (posts, reviews)' },
  { key: 't04', name: 'Tamer Saeed', role: 'traveler (posts, reviews)' },
  { key: 't05', name: 'Rana Ibrahim', role: 'traveler (posts, reviews)' },
  { key: 't06', name: 'Fady Wagdy', role: 'traveler (posts, reviews)' },
  { key: 't07', name: 'Mai Sherif', role: 'traveler (posts, reviews)' },
  { key: 't08', name: 'Hossam Fawzy', role: 'traveler (posts, reviews)' },
  { key: 't09', name: 'Salma Reda', role: 'traveler (posts, reviews)' },
  { key: 't10', name: 'Ziad Hamdy', role: 'traveler (posts, reviews)' },
];

export const AIRLINES = [
  { key: 'AL1', name: 'Lotus Air', code: 'LTA', logo: true },
  { key: 'AL2', name: 'Sphinx Airways', code: 'SPX', logo: false },
  { key: 'AL4', name: 'Oasis Air', code: 'OAS', logo: false },
] as const;

export const HOTELS = [
  {
    key: 'H1',
    name: 'Nile View Hotel Cairo',
    cityId: 'cairo',
    countryCode: 'EG',
    address: '12 Corniche El Nil, Garden City, Cairo',
    description:
      'A four-star hotel on the Nile in Garden City, ten minutes from Tahrir Square.',
    starRating: 4,
    amenities: ['Free Wi-Fi', 'Outdoor pool', 'Breakfast', 'Airport shuttle'],
    photos: 3,
  },
  {
    key: 'H2',
    name: 'Garden Inn Cairo',
    cityId: 'cairo',
    countryCode: 'EG',
    address: '5 Kasr El Aini Street, Cairo',
    description: 'A small three-star guest house near the Egyptian Museum.',
    starRating: 3,
    amenities: ['Free Wi-Fi', 'Breakfast'],
    photos: 0,
  },
  {
    key: 'H4',
    name: 'Luxor Riverside Lodge',
    cityId: 'luxor',
    countryCode: 'EG',
    address: '40 Corniche El Nil, Luxor',
    description: 'A riverside lodge on the east bank, close to Luxor Temple.',
    starRating: 4,
    amenities: ['Free Wi-Fi', 'Garden', 'Breakfast'],
    photos: 0,
  },
] as const;

// Moderators: M1-M5 from the Seed List; m6 runs the Luxor hotel H4 ("moderator optional").
export const MODERATORS = [
  {
    key: 'm1',
    name: 'Lotus Air Moderator',
    role: 'airline_moderator',
    provider: 'AL1',
  },
  {
    key: 'm2',
    name: 'Sphinx Airways Moderator',
    role: 'airline_moderator',
    provider: 'AL2',
  },
  {
    key: 'm3',
    name: 'Nile View Moderator',
    role: 'hotel_moderator',
    provider: 'H1',
  },
  {
    key: 'm4',
    name: 'Garden Inn Moderator',
    role: 'hotel_moderator',
    provider: 'H2',
  },
  {
    key: 'm5',
    name: 'Oasis Air Moderator',
    role: 'airline_moderator',
    provider: 'AL4',
  },
  {
    key: 'm6',
    name: 'Luxor Riverside Moderator',
    role: 'hotel_moderator',
    provider: 'H4',
  },
] as const;

type Cabin = {
  cabinClass: string;
  seats: number;
  price: number;
  freeBags: number;
  maxBagWeightKg: number;
};
// F1: Economy fare 1,000 (1 free bag, 23 kg), Business 2,000.
const ECONOMY: Cabin = {
  cabinClass: 'economy',
  seats: 60,
  price: 100_000,
  freeBags: 1,
  maxBagWeightKg: 23,
};
const BUSINESS: Cabin = {
  cabinClass: 'business',
  seats: 12,
  price: 200_000,
  freeBags: 2,
  maxBagWeightKg: 32,
};

export interface FlightDef {
  key: string;
  airline: 'AL1' | 'AL2' | 'AL4';
  number: string;
  from: string;
  to: string;
  /** Departure day after D (local date at the departure airport). */
  day: number;
  dep: string;
  arr: string;
  /** Arrival day after the departure day (local date at the arrival airport). */
  arrDays: number;
  cabins: Cabin[];
}

// Local times; durations are realistic for December (no summer time on either side).
export const FLIGHTS: FlightDef[] = [
  {
    key: 'F1',
    airline: 'AL1',
    number: 'LTA101',
    from: 'CAI',
    to: 'LXR',
    day: 5,
    dep: '08:00',
    arr: '09:05',
    arrDays: 0,
    cabins: [ECONOMY, BUSINESS],
  },
  {
    key: 'F2',
    airline: 'AL1',
    number: 'LTA102',
    from: 'LXR',
    to: 'CAI',
    day: 9,
    dep: '18:00',
    arr: '19:05',
    arrDays: 0,
    cabins: [ECONOMY, BUSINESS],
  },
  {
    key: 'F3',
    airline: 'AL1',
    number: 'LTA301',
    from: 'CAI',
    to: 'DXB',
    day: 12,
    dep: '10:00',
    arr: '15:20',
    arrDays: 0,
    cabins: [{ ...ECONOMY, seats: 1 }],
  },
  {
    key: 'F4',
    airline: 'AL1',
    number: 'LTA401',
    from: 'CAI',
    to: 'RUH',
    day: 5,
    dep: '11:00',
    arr: '14:10',
    arrDays: 0,
    cabins: [ECONOMY, BUSINESS],
  },
  {
    key: 'F5',
    airline: 'AL1',
    number: 'LTA501',
    from: 'CAI',
    to: 'FRA',
    day: 15,
    dep: '09:00',
    arr: '12:40',
    arrDays: 0,
    cabins: [ECONOMY, BUSINESS],
  },
  // F6 is created 2 days after D, booked, then moved into the past (see seed-eval.ts).
  {
    key: 'F6',
    airline: 'AL1',
    number: 'LTA601',
    from: 'CAI',
    to: 'LHR',
    day: 2,
    dep: '08:00',
    arr: '11:30',
    arrDays: 0,
    cabins: [ECONOMY, BUSINESS],
  },
  {
    key: 'F7',
    airline: 'AL1',
    number: 'LTA701',
    from: 'CAI',
    to: 'JFK',
    day: 7,
    dep: '10:00',
    arr: '15:30',
    arrDays: 0,
    cabins: [ECONOMY, BUSINESS],
  },
  {
    key: 'F8',
    airline: 'AL2',
    number: 'SPX801',
    from: 'CAI',
    to: 'DXB',
    day: 6,
    dep: '13:00',
    arr: '18:20',
    arrDays: 0,
    cabins: [ECONOMY, BUSINESS],
  },
  {
    key: 'F9',
    airline: 'AL4',
    number: 'OAS901',
    from: 'CAI',
    to: 'RUH',
    day: 10,
    dep: '15:00',
    arr: '18:10',
    arrDays: 0,
    cabins: [ECONOMY, BUSINESS],
  },
  {
    key: 'F10',
    airline: 'AL2',
    number: 'SPX110',
    from: 'DXB',
    to: 'CAI',
    day: 5,
    dep: '07:00',
    arr: '08:30',
    arrDays: 0,
    cabins: [ECONOMY, BUSINESS],
  },
  {
    key: 'F11',
    airline: 'AL2',
    number: 'SPX111',
    from: 'CAI',
    to: 'DXB',
    day: 8,
    dep: '20:00',
    arr: '01:20',
    arrDays: 1,
    cabins: [ECONOMY, BUSINESS],
  },
];

// F4 schedule change (NOT1): moved one hour later after FB1 and FB3 are paid.
export const F4_CHANGED = { dep: '12:00', arr: '15:10' };

// EMPTY: a route and date with no flights (FLT-S05, GEN-S02).
export const EMPTY_SEARCH = { from: 'CAI', to: 'HND', day: 5 };

export interface RoomDef {
  key: string;
  hotel: 'H1' | 'H2' | 'H4';
  roomNumber: string;
  pricePerNight: number;
  maxOccupancy: number;
}
export const ROOMS: RoomDef[] = [
  {
    key: 'R1',
    hotel: 'H1',
    roomNumber: '101',
    pricePerNight: 100_000,
    maxOccupancy: 2,
  },
  {
    key: 'R2',
    hotel: 'H1',
    roomNumber: '102',
    pricePerNight: 150_000,
    maxOccupancy: 2,
  },
  {
    key: 'R3',
    hotel: 'H1',
    roomNumber: '103',
    pricePerNight: 120_000,
    maxOccupancy: 2,
  },
  {
    key: 'R4',
    hotel: 'H1',
    roomNumber: '104',
    pricePerNight: 110_000,
    maxOccupancy: 2,
  },
  {
    key: 'R5',
    hotel: 'H1',
    roomNumber: '105',
    pricePerNight: 100_000,
    maxOccupancy: 2,
  },
  {
    key: 'R6',
    hotel: 'H1',
    roomNumber: '106',
    pricePerNight: 200_000,
    maxOccupancy: 2,
  },
  {
    key: 'R7',
    hotel: 'H1',
    roomNumber: '107',
    pricePerNight: 200_000,
    maxOccupancy: 2,
  },
  {
    key: 'R8',
    hotel: 'H1',
    roomNumber: '108',
    pricePerNight: 90_000,
    maxOccupancy: 2,
  },
  {
    key: 'H2-201',
    hotel: 'H2',
    roomNumber: '201',
    pricePerNight: 80_000,
    maxOccupancy: 2,
  },
  {
    key: 'H2-202',
    hotel: 'H2',
    roomNumber: '202',
    pricePerNight: 80_000,
    maxOccupancy: 2,
  },
  {
    key: 'H4-301',
    hotel: 'H4',
    roomNumber: '301',
    pricePerNight: 120_000,
    maxOccupancy: 2,
  },
  {
    key: 'H4-302',
    hotel: 'H4',
    roomNumber: '302',
    pricePerNight: 120_000,
    maxOccupancy: 2,
  },
];
/** Every room is bookable from D+1 to D+30 (H1: "Rooms R1-R8 available D+1 to D+30"). */
export const ROOMS_OPEN = { from: 1, to: 30 };

// P4-P14 (BLG-S02/S05): 11 posts by different people, each with "Luxor" and the tag luxor.
// score = likes + comments: P4-P12 all different, P13 and P14 the same (P13 is older).
export const LUXOR_POSTS = [
  {
    key: 'P4',
    author: 't01',
    score: 11,
    title: 'Sunrise balloon ride over Luxor',
  },
  { key: 'P5', author: 't02', score: 10, title: 'Luxor on a budget' },
  {
    key: 'P6',
    author: 't03',
    score: 9,
    title: 'Three days in Luxor with kids',
  },
  {
    key: 'P7',
    author: 't04',
    score: 8,
    title: 'Karnak at opening time: a Luxor tip',
  },
  { key: 'P8', author: 't05', score: 7, title: 'Where to eat in Luxor' },
  { key: 'P9', author: 't06', score: 6, title: 'Luxor West Bank by bicycle' },
  {
    key: 'P10',
    author: 't07',
    score: 5,
    title: 'Valley of the Kings: Luxor tickets explained',
  },
  { key: 'P11', author: 't08', score: 4, title: 'A felucca evening in Luxor' },
  { key: 'P12', author: 't09', score: 3, title: 'Luxor Temple at night' },
  { key: 'P13', author: 't10', score: 2, title: 'Luxor museum notes' },
  { key: 'P14', author: 'u7', score: 2, title: 'Luxor in winter' },
];

// RV1: 11 reviews of H1 from Completed stays, including one by U5 (HTL-S03/S08, GEN-S03).
export const REVIEWERS = [
  {
    by: 'u5',
    rating: 5,
    text: 'Lovely Nile view and a very helpful front desk.',
  },
  {
    by: 't01',
    rating: 4,
    text: 'Clean rooms, the breakfast could have more choice.',
  },
  { by: 't02', rating: 5, text: 'Great location, we walked to the museum.' },
  {
    by: 't03',
    rating: 3,
    text: 'Good stay, but the street noise at night was loud.',
  },
  { by: 't04', rating: 4, text: 'Friendly staff and a comfortable bed.' },
  {
    by: 't05',
    rating: 5,
    text: 'The pool area is the best part. Will come back.',
  },
  {
    by: 't06',
    rating: 2,
    text: 'Check-in took a long time and the room was not ready.',
  },
  {
    by: 't07',
    rating: 4,
    text: 'Good value for Cairo, the shuttle was on time.',
  },
  { by: 't08', rating: 5, text: 'Perfect for a short city break.' },
  { by: 't09', rating: 3, text: 'Fine for one night, the Wi-Fi was slow.' },
  { by: 't10', rating: 4, text: 'Nice view from the balcony, quiet corridor.' },
];
