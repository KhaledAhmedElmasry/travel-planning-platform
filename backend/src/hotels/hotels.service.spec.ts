import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { BookingStatus, Role } from '../common/enums';
import { NOT_YOUR_HOTEL } from '../common/guards/ownership';
import { HotelsService } from './hotels.service';

// Unit tests of HotelsService with mocked models (F-t-hotels-1). Every expected value comes from
// docs/requirements/Final_ SP1_Reviewed_Requirements UPDATED.xlsx (Mandatory rows 36-53) or the
// answers in .claude/notes/full-audit/01-questions.md; values the sources leave open are marked
// "not in source (Q0)".

const hotelId = new Types.ObjectId();
const otherHotelId = new Types.ObjectId();
const roomId = new Types.ObjectId();
const userId = new Types.ObjectId();

const moderator = {
  id: String(userId),
  role: Role.HotelModerator,
  hotelId: String(hotelId),
} as never;
const moderatorOfOtherHotel = {
  id: String(userId),
  role: Role.HotelModerator,
  hotelId: String(otherHotelId),
} as never;
const actor = { id: String(userId), hotelId: String(hotelId) };
const otherActor = { id: String(userId), hotelId: String(otherHotelId) };

const photoA = new Types.ObjectId();
const photoB = new Types.ObjectId();

function hotelDoc(over: Record<string, unknown> = {}) {
  return {
    _id: hotelId,
    id: String(hotelId),
    name: 'Nile Hotel',
    address: '1 Corniche',
    cityId: 'CAI',
    countryCode: 'EG',
    description: 'A hotel',
    starRating: 4,
    amenities: ['wifi'],
    photos: [
      { _id: photoA, url: '/uploads/a.jpg', filename: 'a.jpg' },
      { _id: photoB, url: '/uploads/b.jpg', filename: 'b.jpg' },
    ],
    checkInTime: '15:00',
    checkOutTime: '11:00',
    cancellationTiers: [
      { daysBefore: 2, refundPercentage: 50 },
      { daysBefore: 7, refundPercentage: 100 },
    ],
    active: true,
    averageRating: 4.5,
    ratingCount: 2,
    get: () => undefined,
    ...over,
  };
}

function roomDoc(over: Record<string, unknown> = {}) {
  return {
    _id: roomId,
    id: String(roomId),
    hotelId,
    roomNumber: '101',
    type: 'double',
    beds: 2,
    maxOccupancy: 3,
    pricePerNight: 5000,
    active: true,
    availableRanges: [],
    blockedRanges: [],
    get: () => undefined,
    ...over,
  };
}

// A mongoose query is awaited directly or chained; this one does both.
function chain(result: unknown) {
  const q: Record<string, jest.Mock> = {};
  for (const m of ['sort', 'skip', 'limit', 'select', 'lean', 'exec']) {
    q[m] = jest.fn(() => q);
  }
  (q as unknown as PromiseLike<unknown>).then = ((
    resolve: (v: unknown) => unknown,
  ) => Promise.resolve(result).then(resolve)) as never;
  return q;
}

function setup() {
  const hotelModel = {
    create: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    findByIdAndUpdate: jest.fn(),
  };
  const roomModel = {
    create: jest.fn(),
    findOne: jest.fn(),
    find: jest.fn(),
    countDocuments: jest.fn(),
    findOneAndUpdate: jest.fn(),
    exists: jest.fn(),
  };
  const bookingModel = {
    find: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    countDocuments: jest.fn(),
  };
  const userModel = { find: jest.fn() };
  const collections: Record<string, { findOne: jest.Mock }> = {
    countries: { findOne: jest.fn().mockResolvedValue({ _id: 'EG' }) },
    cities: {
      findOne: jest.fn().mockResolvedValue({ _id: 'CAI', countryCode: 'EG' }),
    },
  };
  const connection = {
    db: { collection: (name: string) => collections[name] },
  };
  const config = { getOrThrow: jest.fn().mockReturnValue('EGP') };
  const hotelSearch = { findFreeRooms: jest.fn() };
  const inventory = { findTakenNights: jest.fn().mockResolvedValue([]) };
  const service = new HotelsService(
    hotelModel as never,
    roomModel as never,
    bookingModel as never,
    userModel as never,
    connection as never,
    config as never,
    hotelSearch as never,
    inventory as never,
  );
  return {
    service,
    hotelModel,
    roomModel,
    bookingModel,
    userModel,
    collections,
    config,
    hotelSearch,
    inventory,
  };
}

const newHotel = {
  name: 'Nile Hotel',
  address: '1 Corniche',
  cityId: 'CAI',
  countryCode: 'EG',
  description: 'A hotel',
  starRating: 4,
} as never;

describe('HotelsService.createHotel (HTL-01, GEN-08, GEN-12)', () => {
  it('creates an active hotel with the given photos and no amenities by default', async () => {
    // source: HTL-01 (Mandatory row 36) "allow an admin to create a hotel profile".
    const { service, hotelModel } = setup();
    hotelModel.create.mockResolvedValue(hotelDoc());
    const photos = [{ url: '/uploads/a.jpg', filename: 'a.jpg' }];
    await service.createHotel(newHotel, photos);
    expect(hotelModel.create).toHaveBeenCalledWith({
      name: 'Nile Hotel',
      address: '1 Corniche',
      cityId: 'CAI',
      countryCode: 'EG',
      description: 'A hotel',
      starRating: 4,
      amenities: [],
      photos,
      active: true,
    });
  });

  it('accepts exactly 5 photos and rejects 6 with 400', async () => {
    // source: GEN-08 (Mandatory) "up to 5 images per post, activity or hotel"; "Uploads outside
    // these limits are rejected with an error". Message text: not in source (Q0).
    const { service, hotelModel } = setup();
    hotelModel.create.mockResolvedValue(hotelDoc());
    const photo = (n: number) => ({ url: `/u/${n}.jpg`, filename: `${n}.jpg` });
    const five = [1, 2, 3, 4, 5].map(photo);
    await expect(service.createHotel(newHotel, five)).resolves.toBeDefined();
    const six = [1, 2, 3, 4, 5, 6].map(photo);
    await expect(service.createHotel(newHotel, six)).rejects.toThrow(
      new BadRequestException('A hotel can have at most 5 photos.'),
    );
    expect(hotelModel.create).toHaveBeenCalledTimes(1);
  });

  it('rejects a city that is not in the country, an unknown country and an unknown city', async () => {
    // source: GEN-12 "country and city must exist" is the seeded reference data (Mandatory,
    // "seed reference data: airports, cities, countries"); messages: not in source (Q0).
    const a = setup();
    a.collections.cities.findOne.mockResolvedValue({
      _id: 'CAI',
      countryCode: 'FR',
    });
    await expect(a.service.createHotel(newHotel)).rejects.toThrow(
      new BadRequestException('City "CAI" is not in country "EG".'),
    );
    const b = setup();
    b.collections.countries.findOne.mockResolvedValue(null);
    await expect(b.service.createHotel(newHotel)).rejects.toThrow(
      new BadRequestException('Unknown countryCode "EG".'),
    );
    const c = setup();
    c.collections.cities.findOne.mockResolvedValue(null);
    await expect(c.service.createHotel(newHotel)).rejects.toThrow(
      new BadRequestException('Unknown cityId "CAI".'),
    );
    expect(a.hotelModel.create).not.toHaveBeenCalled();
  });
});

describe('HotelsService.updateHotel (HTL-01, GEN-08)', () => {
  it('another hotel moderator is refused with 403 and nothing is written', async () => {
    // source: HTL-01 scenario 3 "Moderator edits another hotel -> denied"; ACC-13.
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    await expect(
      service.updateHotel(String(hotelId), otherActor, { name: 'X' }),
    ).rejects.toThrow(new ForbiddenException(NOT_YOUR_HOTEL));
    expect(hotelModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('a moderator without a hotel is refused with 403', async () => {
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    await expect(
      service.updateHotel(
        String(hotelId),
        { id: 'u', hotelId: null },
        {
          name: 'X',
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a malformed or unknown hotel id is 404', async () => {
    // source: HTL-02 scenario 5 "Unknown hotel id -> not found" (same lookup); not in source
    // (Q0) for update.
    const { service, hotelModel } = setup();
    await expect(
      service.updateHotel('nope', actor, { name: 'X' }),
    ).rejects.toThrow(new NotFoundException('Hotel not found.'));
    hotelModel.findById.mockResolvedValue(null);
    await expect(
      service.updateHotel(String(hotelId), actor, { name: 'X' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('sets only the fields that were sent, in one $set, and returns the updated hotel', async () => {
    // source: HTL-01 (Mandatory row 36) "edit their hotel's profile (name, address, city and
    // country, description, photos, star class, amenities)".
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    hotelModel.findOneAndUpdate.mockReturnValue({
      exec: () => Promise.resolve(hotelDoc({ name: 'New name' })),
    });
    const result = await service.updateHotel(String(hotelId), actor, {
      name: 'New name',
      starRating: 5,
      amenities: ['pool'],
    });
    expect(hotelModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: hotelId },
      { $set: { name: 'New name', starRating: 5, amenities: ['pool'] } },
      { new: true, runValidators: true },
    );
    expect(result.name).toBe('New name');
  });

  it('a changed city must still be in the (unchanged) country', async () => {
    // source: HTL-01 "city and country"; GEN-12 reference data.
    const { service, hotelModel, collections } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    collections.cities.findOne.mockResolvedValue({
      _id: 'PAR',
      countryCode: 'FR',
    });
    await expect(
      service.updateHotel(String(hotelId), actor, { cityId: 'PAR' }),
    ).rejects.toThrow(
      new BadRequestException('City "PAR" is not in country "EG".'),
    );
  });

  it('removes the listed photos, appends the new ones and guards the photo list with its ids', async () => {
    // source: HTL-01 "photos"; GEN-08 up to 5 images per hotel.
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    hotelModel.findOneAndUpdate.mockReturnValue({
      exec: () => Promise.resolve(hotelDoc()),
    });
    const added = { url: '/uploads/c.jpg', filename: 'c.jpg' };
    await service.updateHotel(
      String(hotelId),
      actor,
      { removePhotoIds: [String(photoA)] },
      [added],
    );
    const [filter, update] = hotelModel.findOneAndUpdate.mock
      .calls[0] as unknown[];
    expect((update as { $set: { photos: unknown[] } }).$set.photos).toEqual([
      { _id: photoB, url: '/uploads/b.jpg', filename: 'b.jpg' },
      added,
    ]);
    expect(filter).toEqual({
      _id: hotelId,
      photos: {
        $size: 2,
        $not: { $elemMatch: { _id: { $nin: [photoA, photoB] } } },
      },
    });
  });

  it('an unknown photo id to remove is 400 and nothing is written', async () => {
    // source: GEN-08 "rejected with an error"; message: not in source (Q0).
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    await expect(
      service.updateHotel(String(hotelId), actor, {
        removePhotoIds: ['abc'],
      }),
    ).rejects.toThrow(new BadRequestException('Unknown photo id(s): abc.'));
    expect(hotelModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('keeping 2 photos and adding 3 is allowed (5), adding 4 is 400 (6)', async () => {
    // source: GEN-08 "up to 5 images per ... hotel".
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    hotelModel.findOneAndUpdate.mockReturnValue({
      exec: () => Promise.resolve(hotelDoc()),
    });
    const photo = (n: number) => ({ url: `/u/${n}.jpg`, filename: `${n}.jpg` });
    await expect(
      service.updateHotel(String(hotelId), actor, {}, [
        photo(1),
        photo(2),
        photo(3),
      ]),
    ).resolves.toBeDefined();
    await expect(
      service.updateHotel(String(hotelId), actor, {}, [
        photo(1),
        photo(2),
        photo(3),
        photo(4),
      ]),
    ).rejects.toThrow(
      new BadRequestException(
        'A hotel can have at most 5 photos. It would have 6.',
      ),
    );
  });

  it('nothing sent: returns the hotel without writing', async () => {
    // not in source (Q0): an empty edit is a no-op.
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    const result = await service.updateHotel(String(hotelId), actor, {});
    expect(hotelModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(result.id).toBe(String(hotelId));
  });

  it('a photo list changed by another request at the same moment is 409', async () => {
    // not in source (Q0): concurrency guard of the photo list.
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    hotelModel.findOneAndUpdate.mockReturnValue({
      exec: () => Promise.resolve(null),
    });
    await expect(
      service.updateHotel(String(hotelId), actor, {
        removePhotoIds: [String(photoA)],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

const isoDay = (inDays: number) =>
  new Date(Date.now() + inDays * 86_400_000).toISOString().slice(0, 10);

describe('HotelsService.getHotelDetails (HTL-02)', () => {
  it('shows profile, photos, amenities, times, tiers highest first, rating; no rooms without dates', async () => {
    // source: HTL-02 (Mandatory row 37) "hotel profile, photos, amenities, check-in and check-out
    // times, cancellation policy, average rating ... and the available rooms when dates are
    // provided"; scenario 3 "Without dates -> no room availability list".
    const { service, hotelModel, hotelSearch } = setup();
    hotelModel.findOne.mockResolvedValue(hotelDoc());
    const result = await service.getHotelDetails(String(hotelId), {});
    expect(result).toEqual({
      id: String(hotelId),
      name: 'Nile Hotel',
      address: '1 Corniche',
      cityId: 'CAI',
      countryCode: 'EG',
      description: 'A hotel',
      starRating: 4,
      photos: [
        { id: String(photoA), url: '/uploads/a.jpg' },
        { id: String(photoB), url: '/uploads/b.jpg' },
      ],
      amenities: ['wifi'],
      checkInTime: '15:00',
      checkOutTime: '11:00',
      cancellationTiers: [
        { daysBefore: 7, refundPercentage: 100 },
        { daysBefore: 2, refundPercentage: 50 },
      ],
      averageRating: 4.5,
      ratingCount: 2,
    });
    expect(hotelSearch.findFreeRooms).not.toHaveBeenCalled();
  });

  it('a hotel without times shows 14:00 / 12:00 (not in source (Q0))', async () => {
    const { service, hotelModel } = setup();
    hotelModel.findOne.mockResolvedValue(
      hotelDoc({ checkInTime: undefined, checkOutTime: undefined }),
    );
    const result = await service.getHotelDetails(String(hotelId), {});
    expect([result.checkInTime, result.checkOutTime]).toEqual([
      '14:00',
      '12:00',
    ]);
  });

  it('malformed id, unknown hotel and a deactivated hotel are 404', async () => {
    // source: HTL-02 scenario 5 "Unknown hotel id -> not found"; deactivated visibility is
    // UNSPECIFIED there, HTL-11 lists "active hotels": hiding it is not in source (Q0).
    const { service, hotelModel } = setup();
    await expect(service.getHotelDetails('x', {})).rejects.toThrow(
      new NotFoundException('Hotel not found.'),
    );
    hotelModel.findOne.mockResolvedValue(null);
    await expect(
      service.getHotelDetails(String(hotelId), {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(hotelModel.findOne).toHaveBeenCalledWith({
      _id: String(hotelId),
      active: { $ne: false },
    });
  });

  it('checkIn without checkOut (or the reverse) is 400', async () => {
    // source: HTL-02 "the available rooms when dates are provided" (both dates); message: not in
    // source (Q0).
    const { service, hotelModel } = setup();
    hotelModel.findOne.mockResolvedValue(hotelDoc());
    const msg = new BadRequestException(
      'checkIn and checkOut must be given together.',
    );
    await expect(
      service.getHotelDetails(String(hotelId), { checkIn: isoDay(5) }),
    ).rejects.toThrow(msg);
    await expect(
      service.getHotelDetails(String(hotelId), {
        checkOut: isoDay(6),
      }),
    ).rejects.toThrow(msg);
  });

  it('with dates: free rooms with nights, total = nights x price, platform currency; guests filter', async () => {
    // source: HTL-02 "available rooms when dates are provided"; HTL-16 "nights x that room's
    // price"; PAY-04 platform currency; guests filter: not in source (Q0).
    const { service, hotelModel, hotelSearch } = setup();
    hotelModel.findOne.mockResolvedValue(hotelDoc());
    const free = (id: string, n: string, occ: number, price: number) => ({
      id,
      roomNumber: n,
      type: 'double',
      beds: 1,
      maxOccupancy: occ,
      pricePerNight: price,
    });
    hotelSearch.findFreeRooms.mockResolvedValue([
      free('r1', '101', 2, 4000),
      free('r2', '102', 4, 9000),
    ]);
    const checkIn = isoDay(10);
    const checkOut = isoDay(13);
    const result = await service.getHotelDetails(String(hotelId), {
      checkIn,
      checkOut,
      guests: 3,
    });
    expect(result.availableRooms).toEqual([
      {
        id: 'r2',
        roomNumber: '102',
        type: 'double',
        beds: 1,
        maxOccupancy: 4,
        pricePerNight: 9000,
        nights: 3,
        totalPrice: 27000,
        currency: 'EGP',
        checkIn,
        checkOut,
      },
    ]);
    const [ids, stay] = hotelSearch.findFreeRooms.mock.calls[0] as [
      unknown[],
      { nights: unknown[] },
    ];
    expect(ids).toEqual([hotelId]);
    expect(stay.nights).toHaveLength(3);
  });

  it('with dates and no guests filter every free room is listed; bad dates are 400', async () => {
    // source: HTL-11 "Check-out must be after check-in, and check-in cannot be in the past".
    const { service, hotelModel, hotelSearch } = setup();
    hotelModel.findOne.mockResolvedValue(hotelDoc());
    hotelSearch.findFreeRooms.mockResolvedValue([
      {
        id: 'r1',
        roomNumber: '1',
        type: 't',
        beds: 1,
        maxOccupancy: 1,
        pricePerNight: 100,
      },
    ]);
    const ok = await service.getHotelDetails(String(hotelId), {
      checkIn: isoDay(10),
      checkOut: isoDay(11),
    });
    expect(ok.availableRooms).toHaveLength(1);
    await expect(
      service.getHotelDetails(String(hotelId), {
        checkIn: isoDay(10),
        checkOut: isoDay(10),
      }),
    ).rejects.toThrow(
      new BadRequestException('Check-out must be after check-in.'),
    );
    await expect(
      service.getHotelDetails(String(hotelId), {
        checkIn: isoDay(-2),
        checkOut: isoDay(1),
      }),
    ).rejects.toThrow(
      new BadRequestException('Check-in cannot be in the past.'),
    );
  });
});

describe('HotelsService.findFavouriteSummary (BON-02)', () => {
  it('returns the summary with the first photo, or null for an inactive/unknown hotel', async () => {
    // source: BON-02 favourites list (Bonus sheet); field set: not in source (Q0).
    const { service, hotelModel } = setup();
    hotelModel.findOne.mockResolvedValue(hotelDoc());
    expect(await service.findFavouriteSummary(hotelId)).toEqual({
      id: String(hotelId),
      name: 'Nile Hotel',
      cityId: 'CAI',
      countryCode: 'EG',
      starRating: 4,
      photo: '/uploads/a.jpg',
      averageRating: 4.5,
      ratingCount: 2,
    });
    expect(hotelModel.findOne).toHaveBeenCalledWith({
      _id: hotelId,
      active: { $ne: false },
    });
    hotelModel.findOne.mockResolvedValue(hotelDoc({ photos: [] }));
    expect((await service.findFavouriteSummary(hotelId))?.photo).toBeNull();
    hotelModel.findOne.mockResolvedValue(null);
    expect(await service.findFavouriteSummary(hotelId)).toBeNull();
  });
});

describe('HotelsService.createRoom (HTL-03)', () => {
  const dto = {
    roomNumber: '101',
    type: 'double',
    beds: 2,
    maxOccupancy: 3,
    pricePerNight: 5000,
  } as never;

  it('creates an active room of this hotel and returns it with the platform currency', async () => {
    // source: HTL-03 (Mandatory row 38) "add a room ... with a room number/name unique within the
    // hotel, type, number of beds, maximum occupancy and price per night"; PAY-04.
    const { service, hotelModel, roomModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    roomModel.create.mockResolvedValue(roomDoc());
    const result = await service.createRoom(String(hotelId), actor, dto);
    expect(roomModel.create).toHaveBeenCalledWith({
      hotelId,
      roomNumber: '101',
      type: 'double',
      beds: 2,
      maxOccupancy: 3,
      pricePerNight: 5000,
      active: true,
    });
    expect(result).toMatchObject({
      id: String(roomId),
      hotelId: String(hotelId),
      pricePerNight: 5000,
      currency: 'EGP',
      active: true,
      availableRanges: [],
      blockedRanges: [],
    });
  });

  it('a duplicate room number in the hotel is 409; other errors pass through', async () => {
    // source: HTL-03 scenario 2 "Duplicate number/name in the same hotel -> rejected"; status
    // code and message: not in source (Q0).
    const { service, hotelModel, roomModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    roomModel.create.mockRejectedValueOnce({ code: 11000 });
    await expect(
      service.createRoom(String(hotelId), actor, dto),
    ).rejects.toThrow(
      new ConflictException('Room "101" already exists in this hotel.'),
    );
    const boom = new Error('db down');
    roomModel.create.mockRejectedValueOnce(boom);
    await expect(service.createRoom(String(hotelId), actor, dto)).rejects.toBe(
      boom,
    );
  });

  it("another hotel's moderator is refused with 403 and no room is created", async () => {
    // source: HTL-03 scenario 6 "Another hotel -> denied".
    const { service, hotelModel, roomModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    await expect(
      service.createRoom(String(hotelId), otherActor, dto),
    ).rejects.toThrow(new ForbiddenException(NOT_YOUR_HOTEL));
    expect(roomModel.create).not.toHaveBeenCalled();
  });
});

describe('HotelsService.addAvailableRange (HTL-04)', () => {
  const range = { from: '2027-03-01', to: '2027-03-05' } as never;
  const mocks = () => {
    const s = setup();
    s.hotelModel.findById.mockResolvedValue(hotelDoc());
    s.roomModel.findOne.mockResolvedValue(roomDoc());
    return s;
  };

  it('adds a range that overlaps none, both ends included, sorted by start', async () => {
    // source: HTL-04 (Mandatory row 39) "define non-overlapping date ranges when a room is
    // bookable"; range ends inclusive is agreed in room.schema.ts (not in source (Q0)).
    const { service, roomModel } = mocks();
    roomModel.findOneAndUpdate.mockResolvedValue(
      roomDoc({
        availableRanges: [
          { from: new Date('2027-03-01'), to: new Date('2027-03-05') },
        ],
      }),
    );
    const result = await service.addAvailableRange(
      String(hotelId),
      String(roomId),
      actor,
      range,
    );
    const from = new Date('2027-03-01T00:00:00.000Z');
    const to = new Date('2027-03-05T00:00:00.000Z');
    expect(roomModel.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: roomId,
        availableRanges: {
          $not: { $elemMatch: { from: { $lte: to }, to: { $gte: from } } },
        },
      },
      {
        $push: {
          availableRanges: { $each: [{ from, to }], $sort: { from: 1 } },
        },
      },
      { new: true },
    );
    expect(result).toEqual({
      roomId: String(roomId),
      roomNumber: '101',
      availableRanges: [{ from: '2027-03-01', to: '2027-03-05' }],
      blockedRanges: [],
    });
  });

  it('a range overlapping another is 409', async () => {
    // source: HTL-04 scenario 3 "Range overlapping an existing one -> rejected"; status and
    // message: not in source (Q0).
    const { service, roomModel } = mocks();
    roomModel.findOneAndUpdate.mockResolvedValue(null);
    roomModel.exists.mockResolvedValue({ _id: roomId });
    await expect(
      service.addAvailableRange(String(hotelId), String(roomId), actor, range),
    ).rejects.toThrow(
      new ConflictException(
        'The range overlaps another bookable range of the room.',
      ),
    );
  });

  it('a room deleted a moment ago is 404, not 409', async () => {
    const { service, roomModel } = mocks();
    roomModel.findOneAndUpdate.mockResolvedValue(null);
    roomModel.exists.mockResolvedValue(null);
    await expect(
      service.addAvailableRange(String(hotelId), String(roomId), actor, range),
    ).rejects.toThrow(new NotFoundException('Room not found.'));
  });

  it('to before from is 400, a one-day range (to = from) is accepted, an impossible date is 400', async () => {
    // source: HTL-04 UNSPECIFIED end-before-start; 400 + message: not in source (Q0).
    const { service, roomModel } = mocks();
    roomModel.findOneAndUpdate.mockResolvedValue(roomDoc());
    await expect(
      service.addAvailableRange(String(hotelId), String(roomId), actor, {
        from: '2027-03-05',
        to: '2027-03-04',
      }),
    ).rejects.toThrow(
      new BadRequestException('Invalid dates: "to" must not be before "from".'),
    );
    await expect(
      service.addAvailableRange(String(hotelId), String(roomId), actor, {
        from: '2027-03-05',
        to: '2027-03-05',
      }),
    ).resolves.toBeDefined();
    await expect(
      service.addAvailableRange(String(hotelId), String(roomId), actor, {
        from: '2027-02-30',
        to: '2027-03-05',
      }),
    ).rejects.toThrow(
      new BadRequestException('from is not a valid date: "2027-02-30".'),
    );
  });

  it("another hotel's moderator is 403; a room of another hotel or a malformed room id is 404", async () => {
    // source: HTL-04 scenario 5 "Another hotel's room -> denied".
    const { service, hotelModel, roomModel } = mocks();
    await expect(
      service.addAvailableRange(
        String(hotelId),
        String(roomId),
        otherActor,
        range,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.addAvailableRange(String(hotelId), 'bad', actor, range),
    ).rejects.toThrow(new NotFoundException('Room not found.'));
    roomModel.findOne.mockResolvedValue(null);
    await expect(
      service.addAvailableRange(String(hotelId), String(roomId), actor, range),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(roomModel.findOne).toHaveBeenLastCalledWith({
      _id: String(roomId),
      hotelId,
    });
    expect(hotelModel.findById).toHaveBeenCalled();
  });
});

describe('HotelsService.updatePolicies (HTL-09, HTL-10)', () => {
  const dto = (tiers: { daysBefore: number; refundPercentage: number }[]) =>
    ({
      checkInTime: '15:00',
      checkOutTime: '11:00',
      cancellationTiers: tiers,
    }) as never;

  it('saves the times and the tiers highest threshold first in one update', async () => {
    // source: HTL-09 (Mandatory row 43) "set the hotel's standard check-in and check-out
    // times"; HTL-10 (row 44) tiers with a days-before threshold and a refund percentage.
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    hotelModel.findByIdAndUpdate.mockResolvedValue(
      hotelDoc({
        cancellationTiers: [
          { daysBefore: 0, refundPercentage: 0 },
          { daysBefore: 7, refundPercentage: 100 },
        ],
      }),
    );
    const result = await service.updatePolicies(
      String(hotelId),
      actor,
      dto([
        { daysBefore: 0, refundPercentage: 0 },
        { daysBefore: 7, refundPercentage: 100 },
      ]),
    );
    expect(hotelModel.findByIdAndUpdate).toHaveBeenCalledWith(
      hotelId,
      {
        $set: {
          checkInTime: '15:00',
          checkOutTime: '11:00',
          cancellationTiers: [
            { daysBefore: 7, refundPercentage: 100 },
            { daysBefore: 0, refundPercentage: 0 },
          ],
        },
      },
      { new: true, runValidators: true },
    );
    expect(result).toEqual({
      hotelId: String(hotelId),
      checkInTime: '15:00',
      checkOutTime: '11:00',
      cancellationTiers: [
        { daysBefore: 7, refundPercentage: 100 },
        { daysBefore: 0, refundPercentage: 0 },
      ],
    });
  });

  it('a threshold used twice is 400 and lists the repeated values; nothing is written', async () => {
    // source: HTL-10 "each with a unique days-before-check-in threshold"; message: not in
    // source (Q0).
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    await expect(
      service.updatePolicies(
        String(hotelId),
        actor,
        dto([
          { daysBefore: 3, refundPercentage: 10 },
          { daysBefore: 3, refundPercentage: 20 },
          { daysBefore: 5, refundPercentage: 30 },
          { daysBefore: 5, refundPercentage: 40 },
        ]),
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Each cancellation tier needs a unique daysBefore. Used more than once: 3, 5.',
      ),
    );
    expect(hotelModel.findByIdAndUpdate).not.toHaveBeenCalled();
  });

  it("another hotel's moderator is 403; a hotel deleted a moment ago is 404", async () => {
    // source: HTL-09 / HTL-10 scenario "Another hotel -> denied".
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    await expect(
      service.updatePolicies(String(hotelId), otherActor, dto([])),
    ).rejects.toThrow(new ForbiddenException(NOT_YOUR_HOTEL));
    hotelModel.findByIdAndUpdate.mockResolvedValue(null);
    await expect(
      service.updatePolicies(String(hotelId), actor, dto([])),
    ).rejects.toThrow(new NotFoundException('Hotel not found.'));
  });
});

describe('HotelsService.getBookingPolicies / getRefundTier (HTL-09, HTL-10, HTL-21)', () => {
  it('returns name, times and tiers highest first; defaults when no times are set', async () => {
    // source: HTL-09 "shown on the hotel page and the booking summary"; HTL-10 tiers; default
    // times: not in source (Q0).
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(
      hotelDoc({ checkInTime: undefined, checkOutTime: undefined }),
    );
    expect(await service.getBookingPolicies(String(hotelId))).toEqual({
      hotelId: String(hotelId),
      name: 'Nile Hotel',
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationTiers: [
        { daysBefore: 7, refundPercentage: 100 },
        { daysBefore: 2, refundPercentage: 50 },
      ],
    });
  });

  it('returns null for a malformed id and for an unknown hotel', async () => {
    const { service, hotelModel } = setup();
    expect(await service.getBookingPolicies('bad')).toBeNull();
    expect(hotelModel.findById).not.toHaveBeenCalled();
    hotelModel.findById.mockResolvedValue(null);
    expect(await service.getBookingPolicies(String(hotelId))).toBeNull();
  });

  it('the refund tier is the highest threshold not above the days remaining, else 0%', async () => {
    // source: HTL-10 scenario 3 "Selection: highest threshold not exceeding days remaining
    // before check-in; none -> 0%." Tiers: 7 days -> 100%, 2 days -> 50%.
    const { service, hotelModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    const tier = (days: number) => service.getRefundTier(String(hotelId), days);
    expect(await tier(10)).toEqual({
      refundPercentage: 100,
      tierDaysBefore: 7,
    });
    expect(await tier(7)).toEqual({ refundPercentage: 100, tierDaysBefore: 7 });
    expect(await tier(6)).toEqual({ refundPercentage: 50, tierDaysBefore: 2 });
    expect(await tier(1)).toEqual({
      refundPercentage: 0,
      tierDaysBefore: null,
    });
    await expect(service.getRefundTier('bad', 3)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('HotelsService.getAvailability (HTL-08)', () => {
  const range = (from: string, to: string) => ({
    from: new Date(`${from}T00:00:00.000Z`),
    to: new Date(`${to}T00:00:00.000Z`),
  });

  it('shows each night of each room as available, booked (with reference) or blocked', async () => {
    // source: HTL-08 (Mandatory row 42) "view each room's status for a chosen date range as
    // Available, Booked (with reservation reference) or Blocked".
    const { service, hotelModel, roomModel, inventory, bookingModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    const bookingId = new Types.ObjectId();
    roomModel.find.mockReturnValue(
      chain([
        roomDoc({
          availableRanges: [range('2027-03-01', '2027-03-10')],
          blockedRanges: [range('2027-03-03', '2027-03-03')],
        }),
      ]),
    );
    roomModel.countDocuments.mockReturnValue(chain(1));
    inventory.findTakenNights.mockResolvedValue([
      { roomId, bookingId, night: new Date('2027-03-02T00:00:00.000Z') },
    ]);
    bookingModel.find.mockReturnValue(
      chain([{ _id: bookingId, reference: 'HB-123' }]),
    );
    const result = await service.getAvailability(String(hotelId), moderator, {
      from: '2027-03-01',
      to: '2027-03-04',
    });
    expect(result.items).toEqual([
      {
        id: String(roomId),
        roomNumber: '101',
        dates: [
          { date: '2027-03-01', status: 'available', reference: null },
          { date: '2027-03-02', status: 'booked', reference: 'HB-123' },
          { date: '2027-03-03', status: 'blocked', reference: null },
          { date: '2027-03-04', status: 'available', reference: null },
        ],
      },
    ]);
    expect(result.total).toBe(1);
    expect(inventory.findTakenNights).toHaveBeenCalledWith(
      [roomId],
      new Date('2027-03-01T00:00:00.000Z'),
      new Date('2027-03-04T00:00:00.000Z'),
    );
  });

  it('a range of 366 nights is allowed, 367 is 400', async () => {
    // source: HTL-08 scenario 5 UNSPECIFIED "range validation"; the 366-night limit is not in
    // source (Q0).
    const { service, hotelModel, roomModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    roomModel.find.mockReturnValue(chain([]));
    roomModel.countDocuments.mockReturnValue(chain(0));
    await expect(
      service.getAvailability(String(hotelId), moderator, {
        from: '2027-01-01',
        to: '2028-01-01',
      }),
    ).resolves.toBeDefined();
    await expect(
      service.getAvailability(String(hotelId), moderator, {
        from: '2027-01-01',
        to: '2028-01-02',
      }),
    ).rejects.toThrow(
      new BadRequestException(
        'The date range is too long: choose at most 366 nights.',
      ),
    );
  });

  it("another hotel's moderator is 403 and nothing is read", async () => {
    // source: HTL-08 scenario 4 "Another hotel -> denied".
    const { service, hotelModel, roomModel } = setup();
    hotelModel.findById.mockResolvedValue(hotelDoc());
    await expect(
      service.getAvailability(String(hotelId), moderatorOfOtherHotel, {
        from: '2027-03-01',
        to: '2027-03-02',
      }),
    ).rejects.toThrow(new ForbiddenException(NOT_YOUR_HOTEL));
    expect(roomModel.find).not.toHaveBeenCalled();
  });
});

describe('HotelsService reservations of the hotel (HTL-22, Q21, Q24)', () => {
  const bookingId = new Types.ObjectId();
  const bookingDoc = (over: Record<string, unknown> = {}) => ({
    _id: bookingId,
    userId,
    reference: 'HB-1',
    rooms: [{ roomId, roomNumber: '101', type: 'double' }],
    checkIn: new Date('2027-03-01T00:00:00.000Z'),
    checkOut: new Date('2027-03-04T00:00:00.000Z'),
    status: BookingStatus.Confirmed,
    ...over,
  });
  const account = {
    _id: userId,
    name: 'Account Name',
    email: 'acc@example.com',
    phone: '0100',
  };

  function withBookings(bookings: unknown[], total = bookings.length) {
    const s = setup();
    s.hotelModel.findById.mockResolvedValue(hotelDoc());
    const find = chain(bookings);
    s.bookingModel.find.mockReturnValue(find);
    s.bookingModel.countDocuments.mockReturnValue(chain(total));
    s.userModel.find.mockReturnValue(chain([account]));
    return { ...s, find };
  }

  it('lists guest, dates and status of the hotel reservations, guest from the account', async () => {
    // source: HTL-22 (Mandatory row 53) "view reservations for their hotel (guest, dates,
    // status)"; the guest falls back to the booking account: Q21/Q24 (not in source (Q0) for
    // the fallback).
    const { service, bookingModel } = withBookings([bookingDoc()]);
    const result = await service.listReservations(
      String(hotelId),
      moderator,
      {},
    );
    expect(bookingModel.find).toHaveBeenCalledWith({ hotelId });
    expect(result.items).toEqual([
      {
        id: String(bookingId),
        reference: 'HB-1',
        guest: {
          id: String(userId),
          name: 'Account Name',
          email: 'acc@example.com',
          phone: '0100',
        },
        rooms: [{ roomId: String(roomId), roomNumber: '101', type: 'double' }],
        checkIn: '2027-03-01',
        checkOut: '2027-03-04',
        status: BookingStatus.Confirmed,
      },
    ]);
    expect(result.total).toBe(1);
  });

  it('the guest name and contact set by the moderator win over the account', async () => {
    // source: Q24 answer "moderator edit = guest names, contact details".
    const { service } = withBookings([
      bookingDoc({
        guestName: 'Set Name',
        guestEmail: 'set@example.com',
        guestPhone: '0111',
      }),
    ]);
    const result = await service.listReservations(
      String(hotelId),
      moderator,
      {},
    );
    expect(result.items[0].guest).toEqual({
      id: String(userId),
      name: 'Set Name',
      email: 'set@example.com',
      phone: '0111',
    });
  });

  it('a missing account shows "Unknown guest" with empty email and null phone (not in source (Q0))', async () => {
    const { service, userModel } = withBookings([bookingDoc()]);
    userModel.find.mockReturnValue(chain([]));
    const result = await service.listReservations(
      String(hotelId),
      moderator,
      {},
    );
    expect(result.items[0].guest).toMatchObject({
      name: 'Unknown guest',
      email: '',
      phone: null,
    });
  });

  it('filters by status and by the from/to window, sending only the bounds that were given', async () => {
    // source: Khaled decision 6 Dec 2026 (F-B-13): checkOut > from; HTL-22 filters are UNSPECIFIED; the rest of the window semantics are
    // not in source (Q0).
    const { service, bookingModel } = withBookings([]);
    await service.listReservations(String(hotelId), moderator, {
      status: BookingStatus.Cancelled,
      from: '2027-03-01',
      to: '2027-03-31',
    });
    expect(bookingModel.find).toHaveBeenLastCalledWith({
      hotelId,
      status: BookingStatus.Cancelled,
      checkOut: { $gt: new Date('2027-03-01T00:00:00.000Z') },
      checkIn: { $lte: new Date('2027-03-31T00:00:00.000Z') },
    });
    await service.listReservations(String(hotelId), moderator, {
      from: '2027-03-01',
    });
    expect(bookingModel.find).toHaveBeenLastCalledWith({
      hotelId,
      checkOut: { $gt: new Date('2027-03-01T00:00:00.000Z') },
    });
    await service.listReservations(String(hotelId), moderator, {
      to: '2027-03-31',
    });
    expect(bookingModel.find).toHaveBeenLastCalledWith({
      hotelId,
      checkIn: { $lte: new Date('2027-03-31T00:00:00.000Z') },
    });
  });

  it('"to" before "from" is 400; another hotel is 403', async () => {
    // source: HTL-22 scenario 2 "Another hotel -> denied"; the date check is not in source
    // (Q0).
    const { service, bookingModel } = withBookings([]);
    await expect(
      service.listReservations(String(hotelId), moderator, {
        from: '2027-03-05',
        to: '2027-03-04',
      }),
    ).rejects.toThrow(
      new BadRequestException('"to" must not be before "from".'),
    );
    await expect(
      service.listReservations(String(hotelId), moderatorOfOtherHotel, {}),
    ).rejects.toThrow(new ForbiddenException(NOT_YOUR_HOTEL));
    expect(bookingModel.find).not.toHaveBeenCalled();
  });

  it('the export lists only the Confirmed and Completed reservations, as CSV', async () => {
    // source: Q21 answer "view + export" (moderators); which statuses: "as the FLT-29 passenger
    // CSV" is not in source (Q0).
    const { service, bookingModel } = withBookings([bookingDoc()]);
    const csv = await service.exportReservations(String(hotelId), moderator);
    expect(bookingModel.find).toHaveBeenCalledWith({
      hotelId,
      status: { $in: [BookingStatus.Confirmed, BookingStatus.Completed] },
    });
    expect(csv.split('\n')[0]).toBe(
      'reference,guestName,guestEmail,guestPhone,rooms,checkIn,checkOut,status',
    );
    expect(csv).toContain('HB-1,Account Name,acc@example.com,0100,101');
  });

  it('a reservation that is not of this hotel is 404', async () => {
    // source: ACC-11 / HTL-22: only the hotel's own reservations; message: not in source (Q0).
    const { service, bookingModel } = withBookings([]);
    bookingModel.findOne.mockResolvedValue(null);
    await expect(
      service.findHotelReservation(
        String(hotelId),
        moderator,
        String(bookingId),
      ),
    ).rejects.toThrow(new NotFoundException('Reservation not found.'));
    expect(bookingModel.findOne).toHaveBeenCalledWith({
      _id: String(bookingId),
      hotelId,
    });
  });

  it('editing changes only the guest name/contact of a Confirmed reservation', async () => {
    // source: Q24 answer "names/contact only ... no dates/rooms/seats/flights"; Q21 "edit
    // booking details".
    const { service, bookingModel } = withBookings([]);
    bookingModel.findOne.mockResolvedValue(bookingDoc());
    bookingModel.findOneAndUpdate.mockResolvedValue(
      bookingDoc({ guestName: 'New Name' }),
    );
    const item = await service.updateReservationGuest(
      String(hotelId),
      moderator,
      String(bookingId),
      { guestName: 'New Name', checkIn: '2030-01-01' } as never,
    );
    expect(bookingModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: bookingId, status: BookingStatus.Confirmed },
      { $set: { guestName: 'New Name' } },
      { new: true, runValidators: true },
    );
    expect(item.guest.name).toBe('New Name');
  });

  it('sending no guest field is 400; a non-Confirmed reservation is 409 naming its status', async () => {
    // source: Q24 (guest fields only); the 400/409 messages: not in source (Q0).
    const { service, bookingModel } = withBookings([]);
    await expect(
      service.updateReservationGuest(
        String(hotelId),
        moderator,
        String(bookingId),
        {},
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'Send at least one of guestName, guestEmail, guestPhone.',
      ),
    );
    bookingModel.findOne.mockResolvedValue(
      bookingDoc({ status: BookingStatus.Cancelled }),
    );
    bookingModel.findOneAndUpdate.mockResolvedValue(null);
    await expect(
      service.updateReservationGuest(
        String(hotelId),
        moderator,
        String(bookingId),
        { guestPhone: '0100' },
      ),
    ).rejects.toThrow(
      new ConflictException(
        'This reservation is cancelled; only a confirmed reservation can be changed.',
      ),
    );
  });
});
