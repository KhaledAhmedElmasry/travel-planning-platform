import { ConfigService } from '@nestjs/config';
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
