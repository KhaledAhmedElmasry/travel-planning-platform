import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { BookingStatus, BookingType } from '../common/enums';
import { REFERENCE_ATTEMPTS } from '../payments/booking-reference';
import {
  HOLD_MINUTES,
  HotelBookingsService,
  upcomingHotelBookings,
  upcomingHotelListFilter,
} from './hotel-bookings.service';
import { BookingGroup } from './dto/list-hotel-bookings-query.dto';

// Unit tests of HotelBookingsService with mocked models (F-t-hotels-1). Expected values come from
// docs/requirements/Final_ SP1_Reviewed_Requirements UPDATED.xlsx, Mandatory rows 48-52 (HTL-16,
// HTL-17, HTL-18, HTL-20, HTL-21) and GEN-11; what the sources leave open is marked "not in
// source (Q0)".
// HTL-16: "book one or more available rooms in the same hotel for the same dates in one
// reservation, assigning adults and children (ages 0-17) to each room, with at least one adult
// per reservation. No room's guests may exceed its maximum occupancy. The total price is the sum
// over rooms of nights x that room's price at booking time."
// HTL-18: "hold all selected rooms together for 10 minutes as one Pending Payment reservation. If
// any room overlaps a Confirmed reservation, an unexpired hold or a blocked range, the whole
// request is rejected and nothing is held. ... Dates must satisfy check-out after check-in and
// check-in not in the past."

const NOW = new Date('2027-02-01T10:00:00.000Z');
const userId = new Types.ObjectId();
const hotelId = new Types.ObjectId();
const roomA = new Types.ObjectId();
const roomB = new Types.ObjectId();

const day = (text: string) => new Date(`${text}T00:00:00.000Z`);
const open = [{ from: day('2027-01-01'), to: day('2027-12-31') }];

function roomDoc(id: Types.ObjectId, number: string, over = {}) {
  return {
    _id: id,
    hotelId,
    roomNumber: number,
    type: 'double',
    beds: 2,
    maxOccupancy: 3,
    pricePerNight: 5000,
    active: true,
    availableRanges: open,
    blockedRanges: [],
    ...over,
  };
}

function chain(result: unknown) {
  const q: Record<string, jest.Mock> = {};
  for (const m of ['sort', 'skip', 'limit', 'session', 'exec']) {
    q[m] = jest.fn(() => q);
  }
  (q as unknown as PromiseLike<unknown>).then = ((
    resolve: (v: unknown) => unknown,
  ) => Promise.resolve(result).then(resolve)) as never;
  return q;
}

function setup(rooms: unknown[] = [roomDoc(roomA, '101')]) {
  const session = { id: 'session' };
  const hotelsCollection = {
    findOne: jest.fn().mockResolvedValue({ _id: hotelId, name: 'Nile Hotel' }),
  };
  const roomsCollection = {
    find: jest.fn(() => ({ toArray: () => Promise.resolve(rooms) })),
    updateMany: jest.fn().mockResolvedValue({}),
  };
  const connection = {
    transaction: jest.fn((fn: (s: unknown) => Promise<void>) => fn(session)),
    collection: jest.fn((name: string) =>
      name === 'hotels' ? hotelsCollection : roomsCollection,
    ),
  };
  const bookingModel = {
    create: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateOne: jest.fn(),
    find: jest.fn(),
    countDocuments: jest.fn(),
    exists: jest.fn(),
  };
  const inventory = {
    hold: jest.fn().mockResolvedValue(undefined),
    convertHeldToBooked: jest.fn().mockResolvedValue(true),
  };
  const hotelsService = { getBookingPolicies: jest.fn() };
  const config = { getOrThrow: jest.fn().mockReturnValue('EGP') };
  const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
  const service = new HotelBookingsService(
    bookingModel as never,
    connection as never,
    inventory as never,
    hotelsService as never,
    config as never,
    notifications as never,
  );
  return {
    service,
    session,
    hotelsCollection,
    roomsCollection,
    connection,
    bookingModel,
    inventory,
    hotelsService,
    notifications,
  };
}

function bookingDoc(over: Record<string, unknown> = {}) {
  return {
    _id: new Types.ObjectId(),
    userId,
    hotelId,
    hotelName: 'Nile Hotel',
    checkIn: day('2027-03-01'),
    checkOut: day('2027-03-03'),
    nights: 2,
    rooms: [
      {
        roomId: roomA,
        roomNumber: '101',
        type: 'double',
        beds: 2,
        maxOccupancy: 3,
        adults: 2,
        childrenAges: [5],
        pricePerNight: 5000,
        subtotal: 10000,
      },
    ],
    totalAmount: 10000,
    currency: 'EGP',
    status: BookingStatus.PendingPayment,
    holdExpiresAt: new Date('2027-02-01T10:10:00.000Z'),
    policiesAcceptedAt: null,
    paymentId: null,
    reference: undefined,
    ...over,
  };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  jest.spyOn(Logger.prototype, 'log').mockImplementation();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const request = (over: Record<string, unknown> = {}) =>
  ({
    hotelId: String(hotelId),
    checkIn: '2027-03-01',
    checkOut: '2027-03-03',
    rooms: [{ roomId: String(roomA), adults: 2 }],
    ...over,
  }) as never;

describe('HotelBookingsService.book: request rules (HTL-16, HTL-18)', () => {
  it('check-out must be after check-in; check-in cannot be in the past, today is allowed', async () => {
    // source: HTL-18 "check-out after check-in and check-in not in the past"; today allowed:
    // UNSPECIFIED, not in source (Q0). Nothing is created when it is rejected.
    // Message wording: HTL-11 "Check-out must be after check-in, and check-in cannot be in the past"
    // + GEN-16 "understandable error messages" (same wording as hotel search, PR #488).
    const s = setup();
    s.bookingModel.create.mockResolvedValue([bookingDoc()]);
    await expect(
      s.service.book(
        String(userId),
        request({ checkIn: '2027-03-01', checkOut: '2027-03-01' }),
      ),
    ).rejects.toThrow(
      new BadRequestException('Check-out must be after check-in.'),
    );
    await expect(
      s.service.book(
        String(userId),
        request({ checkIn: '2027-01-31', checkOut: '2027-02-02' }),
      ),
    ).rejects.toThrow(
      new BadRequestException('Check-in cannot be in the past.'),
    );
    expect(s.connection.transaction).not.toHaveBeenCalled();
    await expect(
      s.service.book(
        String(userId),
        request({ checkIn: '2027-02-01', checkOut: '2027-02-02' }),
      ),
    ).resolves.toBeDefined();
  });

  it('the same room twice is 400', async () => {
    // source: HTL-16 one reservation of rooms; "each room once": not in source (Q0).
    const s = setup();
    await expect(
      s.service.book(
        String(userId),
        request({
          rooms: [
            { roomId: String(roomA), adults: 1 },
            { roomId: String(roomA), adults: 1 },
          ],
        }),
      ),
    ).rejects.toThrow(
      new BadRequestException('Each room can be selected only once.'),
    );
  });

  it('a reservation without any adult is 400, even when every room has a guest', async () => {
    // source: HTL-16 scenario 5 "Zero adults across the reservation -> rejected".
    const s = setup();
    await expect(
      s.service.book(
        String(userId),
        request({
          rooms: [{ roomId: String(roomA), adults: 0, childrenAges: [4] }],
        }),
      ),
    ).rejects.toThrow(
      new BadRequestException('A reservation needs at least one adult.'),
    );
  });

  it('a room with only children is accepted when another room has an adult', async () => {
    // source: HTL-16 scenario 5 "a room with only children but another room with an adult ->
    // accepted"; "at least one adult per reservation".
    const s = setup([roomDoc(roomA, '101'), roomDoc(roomB, '102')]);
    s.bookingModel.create.mockResolvedValue([bookingDoc()]);
    await expect(
      s.service.book(
        String(userId),
        request({
          rooms: [
            { roomId: String(roomA), adults: 1 },
            { roomId: String(roomB), adults: 0, childrenAges: [3, 9] },
          ],
        }),
      ),
    ).resolves.toBeDefined();
  });

  it('a room with no guest at all is 400 (not in source (Q0))', async () => {
    // source: HTL-16 scenario 10 "whether a room may have 0 guests" is UNSPECIFIED.
    const s = setup([roomDoc(roomA, '101'), roomDoc(roomB, '102')]);
    await expect(
      s.service.book(
        String(userId),
        request({
          rooms: [
            { roomId: String(roomA), adults: 1 },
            { roomId: String(roomB), adults: 0 },
          ],
        }),
      ),
    ).rejects.toThrow(
      new BadRequestException('Every selected room needs at least one guest.'),
    );
  });
});

describe('HotelBookingsService.book: rooms and availability (HTL-16, HTL-18)', () => {
  it('an unknown hotel and a deactivated hotel are 404, nothing is held', async () => {
    // source: ACC-15 deactivated provider cannot be booked; 404: not in source (Q0).
    const s = setup();
    s.hotelsCollection.findOne.mockResolvedValue(null);
    await expect(s.service.book(String(userId), request())).rejects.toThrow(
      new NotFoundException('Hotel not found.'),
    );
    s.hotelsCollection.findOne.mockResolvedValue({
      _id: hotelId,
      name: 'X',
      active: false,
    });
    await expect(
      s.service.book(String(userId), request()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.inventory.hold).not.toHaveBeenCalled();
    expect(s.bookingModel.create).not.toHaveBeenCalled();
  });

  it('a room that does not exist is 404 naming it', async () => {
    // source: not in source (Q0).
    const s = setup([]);
    await expect(s.service.book(String(userId), request())).rejects.toThrow(
      new NotFoundException(`Room ${String(roomA)} not found.`),
    );
  });

  it('a room of another hotel is 400: all rooms must be in the same hotel', async () => {
    // source: HTL-16 scenario 3 "Rooms from different hotels in one request -> rejected".
    const s = setup([roomDoc(roomA, '101', { hotelId: new Types.ObjectId() })]);
    await expect(s.service.book(String(userId), request())).rejects.toThrow(
      new BadRequestException('All rooms must belong to the selected hotel.'),
    );
    expect(s.bookingModel.create).not.toHaveBeenCalled();
  });

  it('guests equal to the maximum occupancy are accepted, one more is 400', async () => {
    // source: HTL-16 scenario 7 "Guests in a room > its max occupancy -> rejected; equal ->
    // accepted"; children count as guests: UNSPECIFIED in the sources (scenario 10), not in
    // source (Q0). Room max = 3.
    const s = setup();
    s.bookingModel.create.mockResolvedValue([bookingDoc()]);
    await expect(
      s.service.book(
        String(userId),
        request({
          rooms: [{ roomId: String(roomA), adults: 2, childrenAges: [4] }],
        }),
      ),
    ).resolves.toBeDefined();
    await expect(
      s.service.book(
        String(userId),
        request({
          rooms: [{ roomId: String(roomA), adults: 2, childrenAges: [4, 5] }],
        }),
      ),
    ).rejects.toThrow(
      new BadRequestException('Room 101 takes at most 3 guests (4 given).'),
    );
  });

  it.each([
    ['deactivated', { active: false }],
    [
      'outside every bookable range',
      { availableRanges: [{ from: day('2027-03-01'), to: day('2027-03-01') }] },
    ],
    [
      'blocked on the last night',
      { blockedRanges: [{ from: day('2027-03-02'), to: day('2027-03-02') }] },
    ],
  ])('a room %s is 409 and nothing is held', async (_label, over) => {
    // source: HTL-18 "If any room overlaps ... a blocked range, the whole request is rejected
    // and nothing is held"; HTL-06 deactivated rooms are not bookable; HTL-04 bookable ranges.
    const s = setup([roomDoc(roomA, '101', over)]);
    await expect(s.service.book(String(userId), request())).rejects.toThrow(
      new ConflictException(
        'Room 101 is not available for these dates, so nothing was held.',
      ),
    );
    expect(s.roomsCollection.updateMany).not.toHaveBeenCalled();
    expect(s.bookingModel.create).not.toHaveBeenCalled();
    expect(s.inventory.hold).not.toHaveBeenCalled();
  });

  it('the check-out day itself is not a night: a range ending the day before check-out is enough', async () => {
    // source: HTL-18 UNSPECIFIED "whether stays touching overlap"; a stay has nights from
    // check-in up to the day before check-out: not in source (Q0).
    const s = setup([
      roomDoc(roomA, '101', {
        availableRanges: [{ from: day('2027-03-01'), to: day('2027-03-02') }],
      }),
    ]);
    s.bookingModel.create.mockResolvedValue([bookingDoc()]);
    await expect(
      s.service.book(String(userId), request()),
    ).resolves.toBeDefined();
  });

  it('a second room that is not available rejects the whole request', async () => {
    // source: HTL-18 "the whole request is rejected and nothing is held".
    const s = setup([
      roomDoc(roomA, '101'),
      roomDoc(roomB, '102', { active: false }),
    ]);
    await expect(
      s.service.book(
        String(userId),
        request({
          rooms: [
            { roomId: String(roomA), adults: 1 },
            { roomId: String(roomB), adults: 1 },
          ],
        }),
      ),
    ).rejects.toThrow(
      new ConflictException(
        'Room 102 is not available for these dates, so nothing was held.',
      ),
    );
    expect(s.inventory.hold).not.toHaveBeenCalled();
  });

  it('a room-night already held or booked (duplicate key) is 409 and nothing else is saved', async () => {
    // source: HTL-18 "overlaps a Confirmed reservation, an unexpired hold ... the whole request
    // is rejected"; the unique-index mechanism is Area 1's; message: not in source (Q0).
    const s = setup();
    s.bookingModel.create.mockResolvedValue([bookingDoc()]);
    s.inventory.hold.mockRejectedValue({ code: 11000 });
    await expect(s.service.book(String(userId), request())).rejects.toThrow(
      new ConflictException(
        'At least one room is already reserved for these dates, so nothing was held.',
      ),
    );
  });

  it('another error from the transaction is not turned into a 409', async () => {
    const s = setup();
    const boom = new Error('db down');
    s.bookingModel.create.mockRejectedValue(boom);
    await expect(s.service.book(String(userId), request())).rejects.toBe(boom);
  });
});

describe('HotelBookingsService.book: the hold (HTL-16, HTL-18)', () => {
  it('holds all rooms together for 10 minutes as one Pending Payment reservation with the summed total', async () => {
    // source: HTL-18 "hold all selected rooms together for 10 minutes as one Pending Payment
    // reservation"; HTL-16 total "the sum over rooms of nights x that room's price at booking
    // time". 2 nights: 2 x 5000 + 2 x 7000 = 24000. PAY-04 currency.
    const s = setup([
      roomDoc(roomA, '101', { pricePerNight: 5000 }),
      roomDoc(roomB, '102', { pricePerNight: 7000 }),
    ]);
    s.bookingModel.create.mockResolvedValue([bookingDoc()]);
    await s.service.book(
      String(userId),
      request({
        rooms: [
          { roomId: String(roomA), adults: 2, childrenAges: [4] },
          { roomId: String(roomB), adults: 1 },
        ],
      }),
    );
    const expiresAt = new Date('2027-02-01T10:10:00.000Z');
    expect(HOLD_MINUTES).toBe(10);
    expect(s.bookingModel.create).toHaveBeenCalledWith(
      [
        {
          userId: String(userId),
          hotelId,
          hotelName: 'Nile Hotel',
          checkIn: day('2027-03-01'),
          checkOut: day('2027-03-03'),
          nights: 2,
          rooms: [
            {
              roomId: roomA,
              roomNumber: '101',
              type: 'double',
              beds: 2,
              maxOccupancy: 3,
              adults: 2,
              childrenAges: [4],
              pricePerNight: 5000,
              subtotal: 10000,
            },
            {
              roomId: roomB,
              roomNumber: '102',
              type: 'double',
              beds: 2,
              maxOccupancy: 3,
              adults: 1,
              childrenAges: [],
              pricePerNight: 7000,
              subtotal: 14000,
            },
          ],
          totalAmount: 24000,
          currency: 'EGP',
          status: BookingStatus.PendingPayment,
          holdExpiresAt: expiresAt,
        },
      ],
      { session: s.session },
    );
    expect(s.inventory.hold).toHaveBeenCalledWith(
      {
        bookingId: expect.any(Types.ObjectId) as unknown,
        hotelId,
        roomIds: [roomA, roomB],
        nights: [day('2027-03-01'), day('2027-03-02')],
        expiresAt,
        now: NOW,
      },
      s.session,
    );
    expect(s.roomsCollection.updateMany).toHaveBeenCalledWith(
      { _id: { $in: [roomA, roomB] } },
      { $set: { lastReservedAt: NOW } },
      { session: s.session },
    );
  });

  it('returns the reservation: Pending Payment with its hold time, guests counted, no reference yet', async () => {
    // source: HTL-18 Pending Payment hold; HTL-20 "reference, hotel, rooms, dates, guests,
    // total and status" (the reference exists only after payment, HTL-17).
    const s = setup();
    const doc = bookingDoc();
    s.bookingModel.create.mockResolvedValue([doc]);
    const response = await s.service.book(String(userId), request());
    expect(response).toMatchObject({
      id: String(doc._id),
      reference: null,
      status: BookingStatus.PendingPayment,
      holdExpiresAt: new Date('2027-02-01T10:10:00.000Z'),
      hotel: { id: String(hotelId), name: 'Nile Hotel' },
      checkIn: '2027-03-01',
      checkOut: '2027-03-03',
      nights: 2,
      guests: { adults: 2, children: 1 },
      totalAmount: 10000,
      currency: 'EGP',
      paymentId: null,
    });
  });
});

describe('HotelBookingsService reads (HTL-20, ACC-11, ACC-12)', () => {
  it('findOwned looks the reservation up by id AND owner; other ids are 404', async () => {
    // source: HTL-20 scenario 5 "Another user's reservation -> rejected (ACC-11)"; ACC-11 "403/
    // 404"; 404 hides existence (CONVENTIONS, not in source (Q0)).
    const s = setup();
    const doc = bookingDoc();
    s.bookingModel.findOne.mockResolvedValue(doc);
    expect(await s.service.findOwned(String(userId), String(doc._id))).toBe(
      doc,
    );
    expect(s.bookingModel.findOne).toHaveBeenCalledWith({
      _id: String(doc._id),
      userId: String(userId),
    });
    s.bookingModel.findOne.mockResolvedValue(null);
    await expect(
      s.service.findOwned(String(userId), String(doc._id)),
    ).rejects.toThrow(new NotFoundException('Reservation not found.'));
    s.bookingModel.findOne.mockClear();
    await expect(s.service.findOwned(String(userId), 'bad')).rejects.toThrow(
      NotFoundException,
    );
    expect(s.bookingModel.findOne).not.toHaveBeenCalled();
  });

  describe('listOwned groups', () => {
    const list = async (group: BookingGroup | undefined, page?: number) => {
      const s = setup();
      const find = chain([bookingDoc()]);
      s.bookingModel.find.mockReturnValue(find);
      s.bookingModel.countDocuments.mockReturnValue(chain(1));
      const result = await s.service.listOwned(
        String(userId),
        { group, page } as never,
        NOW,
      );
      return {
        s,
        find,
        result,
        filter: (s.bookingModel.find.mock.calls[0] as unknown[])[0],
      };
    };

    it("Cancelled lists only the user's Cancelled reservations", async () => {
      // source: HTL-20 (Mandatory row 51) "grouped as Upcoming, Past and Cancelled".
      const { filter } = await list(BookingGroup.Cancelled);
      expect(filter).toEqual({
        userId: String(userId),
        status: BookingStatus.Cancelled,
      });
    });

    it('Past lists Completed, Expired and Confirmed stays that already started', async () => {
      // source: HTL-20 "Past"; the grouping boundary (check-in) and Expired in Past are
      // UNSPECIFIED (scenario 7): not in source (Q0). Today at 00:00 UTC is the boundary.
      const { filter } = await list(BookingGroup.Past);
      expect(filter).toEqual({
        userId: String(userId),
        $or: [
          {
            status: {
              $in: [BookingStatus.Completed, BookingStatus.Expired],
            },
          },
          {
            status: BookingStatus.Confirmed,
            checkIn: { $lte: day('2027-02-01') },
          },
        ],
      });
    });

    it('Upcoming (also the default) lists Confirmed future stays and unexpired holds', async () => {
      // source: HTL-20 "Upcoming"; GEN-11; holds in Upcoming: team-leader decision 24 Nov, not
      // in source (Q0).
      for (const group of [BookingGroup.Upcoming, undefined]) {
        const { filter } = await list(group);
        expect(filter).toEqual({
          userId: String(userId),
          $or: [
            {
              status: BookingStatus.Confirmed,
              checkIn: { $gt: day('2027-02-01') },
            },
            {
              status: BookingStatus.PendingPayment,
              holdExpiresAt: { $gt: NOW },
            },
          ],
        });
      }
    });

    it('a list row shows reference, hotel, rooms, dates, guests, total and status; the hold time only while Pending Payment', async () => {
      // source: HTL-20 "showing reference, hotel, rooms, dates, guests, total and status".
      const { result } = await list(BookingGroup.Upcoming);
      expect(result.items).toEqual([
        {
          id: expect.any(String) as unknown,
          reference: null,
          hotel: { id: String(hotelId), name: 'Nile Hotel' },
          rooms: [{ roomId: String(roomA), roomNumber: '101', type: 'double' }],
          checkIn: '2027-03-01',
          checkOut: '2027-03-03',
          guests: { adults: 2, children: 1 },
          totalAmount: 10000,
          currency: 'EGP',
          status: BookingStatus.PendingPayment,
          holdExpiresAt: new Date('2027-02-01T10:10:00.000Z'),
        },
      ]);
      const s = setup();
      s.bookingModel.find.mockReturnValue(
        chain([
          bookingDoc({ status: BookingStatus.Confirmed, reference: 'K7QM2X' }),
        ]),
      );
      s.bookingModel.countDocuments.mockReturnValue(chain(1));
      const confirmed = await s.service.listOwned(
        String(userId),
        {} as never,
        NOW,
      );
      expect(confirmed.items[0]).toMatchObject({
        reference: 'K7QM2X',
        holdExpiresAt: null,
      });
    });

    it('pages 10 per page, soonest check-in first', async () => {
      // source: GEN-05 pagination; the order is UNSPECIFIED: not in source (Q0).
      const { find, result } = await list(BookingGroup.Upcoming, 3);
      expect(find.sort).toHaveBeenCalledWith({ checkIn: 1, createdAt: -1 });
      expect(find.skip).toHaveBeenCalledWith(20);
      expect(find.limit).toHaveBeenCalledWith(10);
      expect(result).toMatchObject({ total: 1, page: 3 });
    });
  });

  it('the upcoming filters use today (UTC) as the boundary', () => {
    // source: GEN-11 "upcoming" (Confirmed with a future check-in); ACC-12.
    expect(upcomingHotelBookings(NOW)).toEqual({
      status: BookingStatus.Confirmed,
      checkIn: { $gt: day('2027-02-01') },
    });
    expect(upcomingHotelListFilter(NOW).$or).toHaveLength(2);
  });

  it('hasUpcomingBookings: false for a malformed id, otherwise whether an upcoming reservation exists', async () => {
    // source: ACC-12 "deactivation is blocked while the user has an upcoming reservation"
    // (Mandatory; test of the hotel side).
    const s = setup();
    expect(await s.service.hasUpcomingBookings('bad', NOW)).toBe(false);
    expect(s.bookingModel.exists).not.toHaveBeenCalled();
    s.bookingModel.exists.mockResolvedValue({ _id: 'x' });
    expect(await s.service.hasUpcomingBookings(String(userId), NOW)).toBe(true);
    expect(s.bookingModel.exists).toHaveBeenCalledWith({
      userId: String(userId),
      status: BookingStatus.Confirmed,
      checkIn: { $gt: day('2027-02-01') },
    });
    s.bookingModel.exists.mockResolvedValue(null);
    expect(await s.service.hasUpcomingBookings(String(userId), NOW)).toBe(
      false,
    );
  });
});

describe('HotelBookingsService payment hooks (PAY-01, PAY-02)', () => {
  it('findPayableBooking returns the amounts and times the payment needs, or null', async () => {
    // source: PAY-01/PAY-02 (payment of a Pending Payment booking); shape: interface
    // PayableBooking.
    const s = setup();
    const doc = bookingDoc();
    s.bookingModel.findById.mockResolvedValue(doc);
    expect(await s.service.findPayableBooking(String(doc._id))).toEqual({
      id: String(doc._id),
      userId: String(userId),
      status: BookingStatus.PendingPayment,
      totalAmount: 10000,
      currency: 'EGP',
      holdExpiresAt: new Date('2027-02-01T10:10:00.000Z'),
      policiesAcceptedAt: null,
    });
    s.bookingModel.findById.mockResolvedValue(null);
    expect(await s.service.findPayableBooking('x')).toBeNull();
  });

  it('recording the policy acceptance succeeds only once, while Pending Payment and before the hold expires', async () => {
    // source: PAY-02 "accept the cancellation policy before payment" and HTL-18 hold; one atomic
    // update filter.
    const s = setup();
    const acceptedAt = new Date('2027-02-01T10:05:00.000Z');
    s.bookingModel.updateOne.mockResolvedValue({ modifiedCount: 1 });
    const ok = await s.service.recordPolicyAcceptance('b1', acceptedAt, [
      { daysBefore: 7, refundPercentage: 100, extra: 'dropped' } as never,
    ]);
    expect(ok).toBe(true);
    expect(s.bookingModel.updateOne).toHaveBeenCalledWith(
      {
        _id: 'b1',
        status: BookingStatus.PendingPayment,
        holdExpiresAt: { $gt: acceptedAt },
        policiesAcceptedAt: null,
      },
      {
        $set: {
          policiesAcceptedAt: acceptedAt,
          acceptedCancellationTiers: [{ daysBefore: 7, refundPercentage: 100 }],
        },
      },
    );
    s.bookingModel.updateOne.mockResolvedValue({ modifiedCount: 0 });
    expect(await s.service.recordPolicyAcceptance('b1', acceptedAt, [])).toBe(
      false,
    );
  });

  it('the booking policies are the hotel tiers highest first with its check-in/out times', async () => {
    // source: PAY-02 "show the policies before payment"; HTL-09 times; HTL-10 tiers.
    const s = setup();
    s.bookingModel.findById.mockResolvedValue(bookingDoc());
    s.hotelsService.getBookingPolicies.mockResolvedValue({
      hotelId: String(hotelId),
      name: 'Nile Hotel',
      checkInTime: '15:00',
      checkOutTime: '11:00',
      cancellationTiers: [
        { daysBefore: 2, refundPercentage: 50 },
        { daysBefore: 7, refundPercentage: 100 },
      ],
    });
    expect(await s.service.getBookingPolicies('b1')).toEqual({
      bookingType: BookingType.Hotel,
      hotel: { id: String(hotelId), name: 'Nile Hotel' },
      cancellationTiers: [
        { daysBefore: 7, refundPercentage: 100 },
        { daysBefore: 2, refundPercentage: 50 },
      ],
      checkInTime: '15:00',
      checkOutTime: '11:00',
    });
    expect(s.hotelsService.getBookingPolicies).toHaveBeenCalledWith(
      String(hotelId),
    );
  });

  it('the booking policies are null for an unknown booking or an unknown hotel', async () => {
    const s = setup();
    s.bookingModel.findById.mockResolvedValue(null);
    expect(await s.service.getBookingPolicies('b1')).toBeNull();
    s.bookingModel.findById.mockResolvedValue(bookingDoc());
    s.hotelsService.getBookingPolicies.mockResolvedValue(null);
    expect(await s.service.getBookingPolicies('b1')).toBeNull();
  });
});

describe('HotelBookingsService.confirmPaidBooking (HTL-17, GEN-11)', () => {
  const paymentId = String(new Types.ObjectId());

  it('a paid Pending Payment reservation becomes Confirmed with a 6-character reference, all rooms booked, user notified', async () => {
    // source: HTL-17 (Mandatory row 49) "After successful payment, set the reservation (all its
    // rooms) to Confirmed, generate a unique booking reference ... send an in-app notification
    // with the reservation details"; the reference format (6 characters) is BOOKING reference
    // format, not in source (Q0).
    const s = setup();
    const doc = bookingDoc({
      status: BookingStatus.Confirmed,
      reference: 'K7QM2X',
      rooms: [bookingDoc().rooms[0], bookingDoc().rooms[0]],
    });
    s.bookingModel.findOneAndUpdate.mockResolvedValue(doc);
    const result = await s.service.confirmPaidBooking('b1', paymentId);
    expect(result).toBe('confirmed');
    const [filter, update, options] = s.bookingModel.findOneAndUpdate.mock
      .calls[0] as [unknown, { $set: Record<string, unknown> }, unknown];
    expect(filter).toEqual({
      _id: 'b1',
      status: { $in: [BookingStatus.PendingPayment] },
      holdExpiresAt: { $gt: NOW },
    });
    expect(update.$set.status).toBe(BookingStatus.Confirmed);
    expect(update.$set.confirmedAt).toEqual(NOW);
    expect(String(update.$set.paymentId)).toBe(paymentId);
    expect(update.$set.reference).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
    expect(options).toEqual({ new: true, session: s.session });
    // 2 rooms x 2 nights held room-nights are turned into booked ones.
    expect(s.inventory.convertHeldToBooked).toHaveBeenCalledWith(
      doc._id,
      4,
      s.session,
    );
    expect(s.notifications.notify).toHaveBeenCalledTimes(1);
    const [to, title, message] = s.notifications.notify.mock.calls[0] as [
      unknown,
      string,
      string,
    ];
    expect(to).toBe(userId);
    expect(title).toBe('Hotel reservation confirmed');
    expect(message).toContain('K7QM2X');
    expect(message).toContain(
      'Nile Hotel, 2027-03-01 to 2027-03-03 (2 nights)',
    );
  });

  it('a hold that already expired (or a booking not Pending Payment) is not confirmable and nobody is notified', async () => {
    // source: HTL-18 / GEN-11 "an expired hold can never be confirmed"; HTL-17 scenario 5.
    const s = setup();
    s.bookingModel.findOneAndUpdate.mockResolvedValue(null);
    s.bookingModel.findById.mockReturnValue(
      chain(bookingDoc({ status: BookingStatus.Expired })),
    );
    expect(await s.service.confirmPaidBooking('b1', paymentId)).toBe(
      'not_confirmable',
    );
    expect(s.inventory.convertHeldToBooked).not.toHaveBeenCalled();
    expect(s.notifications.notify).not.toHaveBeenCalled();
  });

  it('a repeated event of the same payment is already_confirmed (no refund, no second notification)', async () => {
    // source: PAY-01 "backend must not confirm a booking before successful payment
    // verification"; duplicate-event handling: not in source (Q0).
    const s = setup();
    s.bookingModel.findOneAndUpdate.mockResolvedValue(null);
    s.bookingModel.findById.mockReturnValue(
      chain(
        bookingDoc({
          status: BookingStatus.Completed,
          paymentId: new Types.ObjectId(paymentId),
        }),
      ),
    );
    expect(await s.service.confirmPaidBooking('b1', paymentId)).toBe(
      'already_confirmed',
    );
    expect(s.notifications.notify).not.toHaveBeenCalled();
  });

  it('held room-nights that cannot be found fail the confirmation and nobody is notified', async () => {
    // source: HTL-17 "all its rooms" are Confirmed together or not at all (transaction).
    const s = setup();
    s.bookingModel.findOneAndUpdate.mockResolvedValue(bookingDoc());
    s.inventory.convertHeldToBooked.mockResolvedValue(false);
    await expect(s.service.confirmPaidBooking('b1', paymentId)).rejects.toThrow(
      'Held room-nights of reservation b1 not found.',
    );
    expect(s.notifications.notify).not.toHaveBeenCalled();
  });

  it('a reference that clashes is retried with a new one, at most 5 times', async () => {
    // source: HTL-17 "generate a unique booking reference"; retry count: not in source (Q0).
    const s = setup();
    s.bookingModel.findOneAndUpdate
      .mockRejectedValueOnce({ code: 11000 })
      .mockRejectedValueOnce({ code: 11000 })
      .mockResolvedValue(bookingDoc({ reference: 'K7QM2X' }));
    expect(await s.service.confirmPaidBooking('b1', paymentId)).toBe(
      'confirmed',
    );
    expect(s.bookingModel.findOneAndUpdate).toHaveBeenCalledTimes(3);

    const t = setup();
    t.bookingModel.findOneAndUpdate.mockRejectedValue({ code: 11000 });
    await expect(t.service.confirmPaidBooking('b1', paymentId)).rejects.toEqual(
      { code: 11000 },
    );
    expect(t.bookingModel.findOneAndUpdate).toHaveBeenCalledTimes(
      REFERENCE_ATTEMPTS,
    );

    const u = setup();
    const boom = new Error('db down');
    u.bookingModel.findOneAndUpdate.mockRejectedValue(boom);
    await expect(u.service.confirmPaidBooking('b1', paymentId)).rejects.toBe(
      boom,
    );
    expect(u.bookingModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });
});

describe('HotelBookingsService.toResponse (HTL-20)', () => {
  it('shows the hold time only while Pending Payment; guests, payment id and reference are mapped', () => {
    // source: HTL-20 "reference, hotel, rooms, dates, guests, total and status".
    const s = setup();
    const paymentId = new Types.ObjectId();
    const confirmed = s.service.toResponse(
      bookingDoc({
        status: BookingStatus.Confirmed,
        reference: 'K7QM2X',
        paymentId,
      }) as never,
    );
    expect(confirmed).toMatchObject({
      reference: 'K7QM2X',
      status: BookingStatus.Confirmed,
      holdExpiresAt: null,
      paymentId: String(paymentId),
      guests: { adults: 2, children: 1 },
      rooms: [
        {
          roomId: String(roomA),
          roomNumber: '101',
          adults: 2,
          childrenAges: [5],
          pricePerNight: 5000,
          subtotal: 10000,
        },
      ],
    });
  });
});
