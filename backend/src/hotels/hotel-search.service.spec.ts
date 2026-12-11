import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { HotelSearchService, qualify } from './hotel-search.service';

// HTL-12 (Requirements UPDATED.xlsx, Mandatory row 46): the price per night shown, filtered and
// sorted is "the price of the cheapest qualifying room". Q27 answer (01-questions.md:71): for a
// multi-room search it is the cheapest room that belongs to some set of `rooms` free rooms that
// together hold all the guests.
describe('qualify (HTL-11 / HTL-12)', () => {
  const room = (maxOccupancy: number, pricePerNight: number) => ({
    maxOccupancy,
    pricePerNight,
  });

  it('multi-room: skips a cheap room that no fitting set can use (Q27 worked example)', () => {
    // source: Q27 answer; 6 guests in 2 rooms: A (1 guest) + any 3-guest room holds 4 < 6, so A
    // is in no fitting set; B + C hold 6, so the cheapest qualifying room is B.
    const free = [room(1, 10), room(3, 50), room(3, 60)];
    expect(qualify(free, 6, 2)).toBe(50);
  });

  it('multi-room: a cheap small room qualifies when a fitting set includes it (exact fit)', () => {
    // source: Q27 answer; 4 guests in 2 rooms: A (1) + B (3) hold exactly 4.
    const free = [room(1, 10), room(3, 50), room(3, 60)];
    expect(qualify(free, 4, 2)).toBe(10);
  });

  it('multi-room: a room is checked with the largest other rooms, not the cheapest', () => {
    // source: Q27 answer; 5 guests in 2 rooms: A (1, 10) fits only with C (4, 90), not with the
    // cheaper B (2, 20), so A qualifies.
    const free = [room(1, 10), room(2, 20), room(4, 90)];
    expect(qualify(free, 5, 2)).toBe(10);
  });

  it('multi-room: three rooms, the cheapest room inside a fitting set of three', () => {
    // source: Q27 answer; 7 guests in 3 rooms: A (1, 5) + the two largest others (2 + 2) hold
    // 5 < 7, so A is out; B (2, 20) + C (2, 30) + D (3, 40) hold 7.
    const free = [room(1, 5), room(2, 20), room(2, 30), room(3, 40)];
    expect(qualify(free, 7, 3)).toBe(20);
  });

  it('multi-room: null when no set of free rooms holds all the guests', () => {
    // source: HTL-11 (Requirements UPDATED.xlsx, Mandatory row 45) + Q27 answer; the two largest
    // rooms hold 6 < 7, so the hotel does not qualify.
    const free = [room(1, 10), room(3, 50), room(3, 60)];
    expect(qualify(free, 7, 2)).toBeNull();
  });

  it('null when the hotel has fewer free rooms than requested', () => {
    // source: HTL-11 (Mandatory row 45), the stay needs `rooms` free rooms.
    expect(qualify([room(4, 50)], 2, 2)).toBeNull();
    expect(qualify([], 1, 1)).toBeNull();
  });

  it('one room: the cheapest free room that holds all the guests (unchanged)', () => {
    // source: HTL-12 (Mandatory row 46) "price of the cheapest qualifying room"; the 1-guest room
    // cannot hold 2 guests.
    const free = [room(1, 3000), room(2, 9000), room(4, 12000)];
    expect(qualify(free, 2, 1)).toBe(9000);
    expect(qualify(free, 5, 1)).toBeNull();
  });
});

// PAY-04 (Requirements UPDATED.xlsx, Mandatory row 98): "All flight and hotel prices ... shall use
// a single platform currency." Q-G19-1 answer (team leader, 4 Dec 2026): the search response
// carries that currency at the top. A search with no hotel at all in the place returns before any
// room is read, so it is checked here (the system test cannot guarantee an empty city).
describe('HotelSearchService.search: platform currency (PAY-04, Q-G19-1)', () => {
  const isoDay = (inDays: number) =>
    new Date(Date.now() + inDays * 86_400_000).toISOString().slice(0, 10);

  it('an empty search page still carries the platform currency from the config', async () => {
    const find = jest.fn().mockResolvedValue([]);
    // The configuration is the external boundary: PLATFORM_CURRENCY = EGP here.
    const config = {
      getOrThrow: (key: string) =>
        key === 'PLATFORM_CURRENCY' ? 'EGP' : undefined,
    } as unknown as ConfigService;
    const service = new HotelSearchService(
      { find } as never,
      {} as never,
      {} as never,
      config,
    );
    const page = await service.search({
      city: 'tokyo',
      checkIn: isoDay(30),
      checkOut: isoDay(31),
      guests: 1,
    });
    expect(find).toHaveBeenCalledTimes(1);
    expect(page).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      totalPages: 0,
      currency: 'EGP',
    });
  });
});

// F-t-hotels-1: the rest of HotelSearchService (HTL-11, HTL-12, HTL-15) with mocked models.
// Expected values come from Requirements UPDATED.xlsx Mandatory rows 45 (HTL-11), 46 (HTL-12) and
// 47 (HTL-15); what the sources leave open is marked "not in source (Q0)".
describe('HotelSearchService with mocked models (HTL-11, HTL-12, HTL-15)', () => {
  const dayText = (inDays: number) =>
    new Date(Date.now() + inDays * 86_400_000).toISOString().slice(0, 10);
  const dayDate = (inDays: number) =>
    new Date(`${dayText(inDays)}T00:00:00.000Z`);

  const hotel = (
    name: string,
    over: Record<string, unknown> = {},
  ): Record<string, unknown> => {
    const _id = new Types.ObjectId();
    return {
      _id,
      id: String(_id),
      name,
      cityId: 'CAI',
      countryCode: 'EG',
      starRating: 4,
      photos: [{ url: `/uploads/${name}.jpg` }],
      averageRating: 4,
      ratingCount: 3,
      ...over,
    };
  };
  const room = (
    h: Record<string, unknown>,
    roomNumber: string,
    maxOccupancy: number,
    pricePerNight: number,
    over: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    return {
      _id,
      id: String(_id),
      hotelId: h._id,
      roomNumber,
      type: 'double',
      beds: 1,
      maxOccupancy,
      pricePerNight,
      active: true,
      availableRanges: [{ from: dayDate(-1), to: dayDate(400) }],
      blockedRanges: [],
      ...over,
    };
  };

  function setup(hotels: unknown[], rooms: unknown[]) {
    const hotelModel = {
      find: jest.fn().mockResolvedValue(hotels),
      findOne: jest.fn().mockResolvedValue(hotels[0] ?? null),
    };
    const roomFind = {
      sort: jest.fn().mockResolvedValue(rooms),
    };
    const roomModel = { find: jest.fn().mockReturnValue(roomFind) };
    const inventory = { findTakenNights: jest.fn().mockResolvedValue([]) };
    const config = { getOrThrow: jest.fn().mockReturnValue('EGP') };
    const service = new HotelSearchService(
      hotelModel as never,
      roomModel as never,
      inventory as never,
      config as never,
    );
    return { service, hotelModel, roomModel, roomFind, inventory };
  }
  const query = (over: Record<string, unknown> = {}) =>
    ({
      city: 'CAI',
      checkIn: dayText(10),
      checkOut: dayText(12),
      guests: 2,
      ...over,
    }) as never;

  describe('search: input rules (HTL-11)', () => {
    it('neither city nor country is 400', async () => {
      // source: HTL-11 (Mandatory row 45) "search hotels by city or country"; message: not in
      // source (Q0).
      const { service, hotelModel } = setup([], []);
      await expect(service.search(query({ city: undefined }))).rejects.toThrow(
        new BadRequestException('Give a city or a country.'),
      );
      expect(hotelModel.find).not.toHaveBeenCalled();
    });

    it('check-out must be after check-in and check-in cannot be in the past; today is allowed', async () => {
      // source: HTL-11 "Check-out must be after check-in, and check-in cannot be in the past";
      // "today" is UNSPECIFIED in the sources (scenario 9): allowing it is not in source (Q0).
      const { service } = setup([], []);
      await expect(
        service.search(query({ checkIn: dayText(5), checkOut: dayText(5) })),
      ).rejects.toThrow(
        new BadRequestException('Check-out must be after check-in.'),
      );
      await expect(
        service.search(query({ checkIn: dayText(-1), checkOut: dayText(2) })),
      ).rejects.toThrow(
        new BadRequestException('Check-in cannot be in the past.'),
      );
      await expect(
        service.search(query({ checkIn: dayText(0), checkOut: dayText(1) })),
      ).resolves.toBeDefined();
    });

    it('more rooms than guests is 400; as many rooms as guests is allowed', async () => {
      // source: HTL-11 scenario 11 "rooms <1 validation" UNSPECIFIED; the rule "every room needs
      // at least one guest" and its message: not in source (Q0).
      const { service } = setup([], []);
      await expect(
        service.search(query({ guests: 2, rooms: 3 })),
      ).rejects.toThrow(
        new BadRequestException(
          'rooms cannot be more than guests: every room needs at least one guest.',
        ),
      );
      await expect(
        service.search(query({ guests: 2, rooms: 2 })),
      ).resolves.toBeDefined();
    });

    it('minPrice above maxPrice is 400; equal is allowed', async () => {
      // source: HTL-12 scenario 6 "min > max behaviour" UNSPECIFIED: not in source (Q0).
      const { service } = setup([], []);
      await expect(
        service.search(query({ minPrice: 5001, maxPrice: 5000 })),
      ).rejects.toThrow(
        new BadRequestException('minPrice cannot be greater than maxPrice.'),
      );
      await expect(
        service.search(query({ minPrice: 5000, maxPrice: 5000 })),
      ).resolves.toBeDefined();
    });
  });

  describe('search: hotel filter (HTL-11, HTL-12)', () => {
    it('asks only for active hotels of the city; a country search filters by country', async () => {
      // source: HTL-11 "by city or country ... list active hotels".
      const { service, hotelModel } = setup([], []);
      await service.search(query());
      expect(hotelModel.find).toHaveBeenLastCalledWith({
        active: { $ne: false },
        cityId: 'CAI',
      });
      await service.search(query({ city: undefined, country: 'EG' }));
      expect(hotelModel.find).toHaveBeenLastCalledWith({
        active: { $ne: false },
        countryCode: 'EG',
      });
    });

    it('a minimum rating asks for rated hotels at or above it; no rating filter keeps unrated hotels', async () => {
      // source: HTL-12 "minimum average rating (1-5; unrated hotels are excluded when a rating
      // filter is set)"; scenario 3 "not set -> unrated included".
      const { service, hotelModel } = setup([], []);
      await service.search(query({ minRating: 4 }));
      expect(hotelModel.find).toHaveBeenLastCalledWith({
        active: { $ne: false },
        cityId: 'CAI',
        ratingCount: { $gt: 0 },
        averageRating: { $gte: 4 },
      });
      await service.search(query());
      expect(hotelModel.find).toHaveBeenLastCalledWith({
        active: { $ne: false },
        cityId: 'CAI',
      });
    });
  });

  describe('search: free rooms, price and sorting (HTL-11, HTL-12)', () => {
    it('lists a hotel with its cheapest qualifying room price, first photo, rating and free-room count', async () => {
      // source: HTL-11 "list active hotels that have at least that many rooms free ... whose
      // combined maximum occupancy covers the guests"; HTL-12 "price of the cheapest qualifying
      // room"; PAY-04 currency.
      const a = hotel('Alpha');
      const rooms = [
        room(a, '1', 1, 1000), // cannot hold 2 guests alone
        room(a, '2', 2, 5000),
        room(a, '3', 4, 9000),
      ];
      const { service } = setup([a], rooms);
      const page = await service.search(query());
      expect(page.items).toEqual([
        {
          id: a.id,
          name: 'Alpha',
          cityId: 'CAI',
          countryCode: 'EG',
          starRating: 4,
          photo: '/uploads/Alpha.jpg',
          averageRating: 4,
          ratingCount: 3,
          pricePerNight: 5000,
          currency: 'EGP',
          freeRooms: 3,
        },
      ]);
      expect(page.total).toBe(1);
    });

    it('a hotel without photos shows photo null; without ratings shows 0 / 0', async () => {
      // source: HTL-12 "unrated hotels"; the 0 / null display: not in source (Q0).
      const a = hotel('Alpha', {
        photos: [],
        averageRating: undefined,
        ratingCount: undefined,
      });
      const { service } = setup([a], [room(a, '1', 2, 5000)]);
      const [item] = (await service.search(query())).items;
      expect(item).toMatchObject({
        photo: null,
        averageRating: 0,
        ratingCount: 0,
      });
    });

    it('rooms default to 1; two rooms need two free rooms holding all the guests', async () => {
      // source: HTL-11 "number of rooms (default 1)"; Q27 answer for the multi-room price.
      const a = hotel('Alpha');
      const rooms = [room(a, '1', 3, 4000), room(a, '2', 3, 6000)];
      const { service } = setup([a], rooms);
      expect((await service.search(query({ guests: 3 }))).items).toHaveLength(
        1,
      );
      // 5 guests do not fit in one room of 3, but fit in two rooms of 3.
      expect((await service.search(query({ guests: 5 }))).items).toHaveLength(
        0,
      );
      const two = await service.search(query({ guests: 5, rooms: 2 }));
      expect(two.items).toHaveLength(1);
      expect(two.items[0].pricePerNight).toBe(4000);
      // one hotel with a single room cannot give 2 rooms
      const b = hotel('Beta');
      const single = setup([b], [room(b, '1', 9, 1000)]);
      expect(
        (await single.service.search(query({ guests: 2, rooms: 2 }))).items,
      ).toHaveLength(0);
    });

    it('rooms with a night taken, blocked, deactivated or outside a bookable range are not free', async () => {
      // source: HTL-11 scenario 6 "Rooms booked (Confirmed), held, blocked, deactivated, or
      // outside bookable ranges are not free".
      const a = hotel('Alpha');
      const taken = room(a, 'taken', 2, 1000);
      const blocked = room(a, 'blocked', 2, 2000, {
        blockedRanges: [{ from: dayDate(11), to: dayDate(11) }],
      });
      const inactive = room(a, 'inactive', 2, 3000, { active: false });
      const outside = room(a, 'outside', 2, 4000, {
        availableRanges: [{ from: dayDate(10), to: dayDate(10) }],
      });
      const free = room(a, 'free', 2, 9000);
      const { service, inventory } = setup(
        [a],
        [taken, blocked, inactive, outside, free],
      );
      inventory.findTakenNights.mockResolvedValue([
        {
          roomId: taken._id,
          bookingId: new Types.ObjectId(),
          night: dayDate(10),
        },
      ]);
      const [item] = (await service.search(query())).items;
      expect(item.pricePerNight).toBe(9000);
      expect(item.freeRooms).toBe(1);
    });

    it('the price filter includes the minimum and the maximum price and excludes the rest', async () => {
      // source: HTL-12 "inclusive minimum and maximum price per night (price of the cheapest
      // qualifying room)".
      const names = ['A', 'B', 'C', 'D'];
      const prices = [1999, 2000, 3000, 3001];
      const hotels = names.map((n) => hotel(n));
      const rooms = hotels.map((h, i) => room(h, '1', 2, prices[i]));
      const { service } = setup(hotels, rooms);
      const page = await service.search(
        query({ minPrice: 2000, maxPrice: 3000 }),
      );
      expect(page.items.map((i) => i.name)).toEqual(['B', 'C']);
      const onlyMin = await service.search(query({ minPrice: 3000 }));
      expect(onlyMin.items.map((i) => i.name)).toEqual(['C', 'D']);
      const onlyMax = await service.search(query({ maxPrice: 2000 }));
      expect(onlyMax.items.map((i) => i.name)).toEqual(['A', 'B']);
    });

    it('sorts by price ascending by default, ties by name; descending on request', async () => {
      // source: HTL-12 "sort the results by that price or by rating"; direction/default and
      // tie-break: not in source (Q0) (sort order is UNSPECIFIED, scenario 6).
      const hotels = ['Zeta', 'Beta', 'Alpha'].map((n) => hotel(n));
      const prices = [3000, 3000, 5000];
      const rooms = hotels.map((h, i) => room(h, '1', 2, prices[i]));
      const { service } = setup(hotels, rooms);
      expect((await service.search(query())).items.map((i) => i.name)).toEqual([
        'Beta',
        'Zeta',
        'Alpha',
      ]);
      const desc = await service.search(query({ sortOrder: 'desc' }));
      expect(desc.items.map((i) => i.name)).toEqual(['Alpha', 'Beta', 'Zeta']);
    });

    it('sorts by rating, unrated hotels last in both directions, ties cheaper first', async () => {
      // source: HTL-12 "sort ... by rating"; where unrated hotels go: UNSPECIFIED, not in source
      // (Q0).
      const specs: [string, number, number, number][] = [
        ['Low', 3, 5, 1000],
        ['High', 5, 5, 9000],
        ['HighCheap', 5, 5, 4000],
        ['New', 0, 0, 100],
      ];
      const hotels = specs.map(([n, avg, count]) =>
        hotel(n, { averageRating: avg, ratingCount: count }),
      );
      const rooms = hotels.map((h, i) => room(h, '1', 2, specs[i][3]));
      const { service } = setup(hotels, rooms);
      const asc = await service.search(query({ sortBy: 'rating' }));
      expect(asc.items.map((i) => i.name)).toEqual([
        'Low',
        'HighCheap',
        'High',
        'New',
      ]);
      const desc = await service.search(
        query({ sortBy: 'rating', sortOrder: 'desc' }),
      );
      expect(desc.items.map((i) => i.name)).toEqual([
        'HighCheap',
        'High',
        'Low',
        'New',
      ]);
    });

    it('pages the results: 10 per page, the total counts all hotels', async () => {
      // source: GEN-05 pagination (10 per page); the page size is in common/dto, not in the
      // search rule.
      const hotels = Array.from({ length: 12 }, (_, i) =>
        hotel(`H${String(i).padStart(2, '0')}`),
      );
      const rooms = hotels.map((h) => room(h, '1', 2, 1000));
      const { service } = setup(hotels, rooms);
      const second = await service.search(query({ page: 2 }));
      expect(second.items.map((i) => i.name)).toEqual(['H10', 'H11']);
      expect(second).toMatchObject({ total: 12, page: 2, totalPages: 2 });
    });

    it('no hotel at all in the place returns before any room is read', async () => {
      const { service, roomModel } = setup([], []);
      const page = await service.search(query());
      expect(page.items).toEqual([]);
      expect(roomModel.find).not.toHaveBeenCalled();
    });
  });

  describe('findFreeRooms (HTL-15, HTL-18)', () => {
    const stayOf = (from: number, to: number) => ({
      checkIn: dayDate(from),
      checkOut: dayDate(to),
      nights: Array.from({ length: to - from }, (_, i) => dayDate(from + i)),
    });

    it('asks for active rooms whose bookable range touches the stay, cheapest first, and checks the nights taken', async () => {
      // source: HTL-15 scenario 1 "Lists every room free for the whole searched stay".
      const a = hotel('Alpha');
      const r = room(a, '1', 2, 1000);
      const { service, roomModel, roomFind, inventory } = setup([a], [r]);
      const ids = [a._id as Types.ObjectId];
      const stay = stayOf(10, 13);
      const found = await service.findFreeRooms(ids, stay);
      expect(roomModel.find).toHaveBeenCalledWith({
        hotelId: { $in: ids },
        active: { $ne: false },
        availableRanges: {
          $elemMatch: {
            from: { $lte: dayDate(12) },
            to: { $gte: dayDate(10) },
          },
        },
      });
      expect(roomFind.sort).toHaveBeenCalledWith({
        pricePerNight: 1,
        roomNumber: 1,
      });
      expect(inventory.findTakenNights).toHaveBeenCalledWith(
        [r._id],
        dayDate(10),
        dayDate(12),
      );
      expect(found).toHaveLength(1);
    });

    it('a room taken on ANY night of the stay is not free; with no bookable room the inventory is not read', async () => {
      // source: HTL-11 "free for the whole stay"; HTL-18.
      const a = hotel('Alpha');
      const r1 = room(a, '1', 2, 1000);
      const r2 = room(a, '2', 2, 2000);
      const { service, inventory } = setup([a], [r1, r2]);
      inventory.findTakenNights.mockResolvedValue([
        {
          roomId: r1._id,
          bookingId: new Types.ObjectId(),
          night: dayDate(12),
        },
      ]);
      const free = await service.findFreeRooms(
        [a._id as Types.ObjectId],
        stayOf(10, 13),
      );
      expect(free.map((f) => f.roomNumber)).toEqual(['2']);

      const none = setup([a], [room(a, 'x', 2, 1, { active: false })]);
      expect(
        await none.service.findFreeRooms(
          [a._id as Types.ObjectId],
          stayOf(10, 13) as never,
        ),
      ).toEqual([]);
      expect(none.inventory.findTakenNights).not.toHaveBeenCalled();
    });
  });

  describe('listAvailableRooms (HTL-15)', () => {
    it('shows type, beds, max occupancy, price per night and total (nights x price) with the stay dates', async () => {
      // source: HTL-15 (Mandatory row 47) "showing type, beds, maximum occupancy, price per night
      // and total stay price"; PAY-04 currency.
      const a = hotel('Alpha');
      const r = room(a, '7', 3, 4500, { beds: 2, type: 'suite' });
      const { service } = setup([a], [r]);
      const page = await service.listAvailableRooms(String(a.id), {
        checkIn: dayText(10),
        checkOut: dayText(13),
      });
      expect(page.items).toEqual([
        {
          id: r.id,
          roomNumber: '7',
          type: 'suite',
          beds: 2,
          maxOccupancy: 3,
          pricePerNight: 4500,
          nights: 3,
          totalPrice: 13500,
          currency: 'EGP',
          checkIn: dayText(10),
          checkOut: dayText(13),
        },
      ]);
      expect(page.total).toBe(1);
    });

    it('an unknown or inactive hotel is 404; no free room is an empty page', async () => {
      // source: HTL-15 scenario 5 "behaviour when no rooms free" UNSPECIFIED; 404: not in source
      // (Q0).
      const a = hotel('Alpha');
      const { service, hotelModel } = setup([a], []);
      const empty = await service.listAvailableRooms(String(a.id), {
        checkIn: dayText(10),
        checkOut: dayText(11),
      });
      expect(empty.items).toEqual([]);
      expect(hotelModel.findOne).toHaveBeenCalledWith(
        { _id: String(a.id), active: { $ne: false } },
        { _id: 1 },
      );
      hotelModel.findOne.mockResolvedValue(null);
      await expect(
        service.listAvailableRooms(String(a.id), {
          checkIn: dayText(10),
          checkOut: dayText(11),
        }),
      ).rejects.toThrow(new NotFoundException('Hotel not found.'));
    });

    it('invalid stay dates are 400', async () => {
      // source: HTL-15 scenario 4 UNSPECIFIED, "HTL-11/HTL-18 rules presumably"; HTL-11 and
      // HTL-18 "Dates must satisfy check-out after check-in and check-in not in the past".
      const a = hotel('Alpha');
      const { service } = setup([a], []);
      await expect(
        service.listAvailableRooms(String(a.id), {
          checkIn: dayText(5),
          checkOut: dayText(5),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.listAvailableRooms(String(a.id), {
          checkIn: dayText(-3),
          checkOut: dayText(5),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('pages the rooms 10 per page, the total counts all free rooms', async () => {
      // source: GEN-05 pagination.
      const a = hotel('Alpha');
      const rooms = Array.from({ length: 12 }, (_, i) =>
        room(a, String(i + 1).padStart(2, '0'), 2, 1000 + i),
      );
      const { service } = setup([a], rooms);
      const page = await service.listAvailableRooms(String(a.id), {
        checkIn: dayText(10),
        checkOut: dayText(11),
        page: 2,
      });
      expect(page.items.map((i) => i.roomNumber)).toEqual(['11', '12']);
      expect(page).toMatchObject({ total: 12, page: 2 });
    });
  });
});
