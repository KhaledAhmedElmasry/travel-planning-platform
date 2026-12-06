import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { Role } from '../common/enums';
import { NOT_YOUR_HOTEL } from '../common/guards/ownership';
import { RoomAvailabilityAction } from './dto/update-room-availability.dto';
import { RoomsService } from './rooms.service';

// Unit tests of RoomsService with mocked models (F-t-hotels-1). Expected values come from
// docs/requirements/Final_ SP1_Reviewed_Requirements UPDATED.xlsx, Mandatory row 40 (HTL-05) and
// row 41 (HTL-06); what the sources leave open is marked "not in source (Q0)".
// HTL-05: "edit a room's beds, occupancy, price and availability. Price changes do not affect
// existing reservations, and availability cannot be removed for dates with confirmed
// reservations."
// HTL-06: "block date ranges for a room and to deactivate or delete a room. Blocking,
// deactivation or deletion is rejected if it overlaps any Confirmed or Pending Payment
// reservation. Deactivated rooms are excluded from search; deletion is allowed only for rooms
// that have never been reserved."

const hotelId = new Types.ObjectId();
const otherHotelId = new Types.ObjectId();
const roomId = new Types.ObjectId();
const moderator = {
  id: 'u1',
  role: Role.HotelModerator,
  hotelId: String(hotelId),
} as never;
const otherModerator = {
  id: 'u2',
  role: Role.HotelModerator,
  hotelId: String(otherHotelId),
} as never;

const day = (text: string) => new Date(`${text}T00:00:00.000Z`);
const range = (from: string, to: string) => ({
  from: day(from),
  to: day(to),
});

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
    availableRanges: [range('2027-03-01', '2027-03-10')],
    blockedRanges: [],
    lastReservedAt: null,
    get: () => undefined,
    ...over,
  };
}

// A mongoose query: chainable, and awaited directly.
function chain(result: unknown) {
  const q: Record<string, jest.Mock> = {};
  for (const m of ['sort', 'skip', 'limit', 'session', 'exec', 'lean']) {
    q[m] = jest.fn(() => q);
  }
  (q as unknown as PromiseLike<unknown>).then = ((
    resolve: (v: unknown) => unknown,
  ) => Promise.resolve(result).then(resolve)) as never;
  return q;
}

function setup() {
  const session = { id: 'session' };
  const hotelModel = {
    findById: jest.fn(() => chain({ _id: hotelId, active: true })),
  };
  const roomModel = {
    find: jest.fn(),
    countDocuments: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    deleteOne: jest.fn(),
  };
  const bookingModel = { distinct: jest.fn(), exists: jest.fn() };
  const connection = {
    transaction: jest.fn((fn: (s: unknown) => Promise<void>) => fn(session)),
    model: jest.fn(() => bookingModel),
  };
  const inventory = { findTakenNights: jest.fn().mockResolvedValue([]) };
  const config = { getOrThrow: jest.fn().mockReturnValue('EGP') };
  const service = new RoomsService(
    hotelModel as never,
    roomModel as never,
    connection as never,
    inventory as never,
    config as never,
  );
  roomModel.findOne.mockReturnValue(chain(roomDoc()));
  roomModel.findOneAndUpdate.mockImplementation(
    (_f: unknown, update: { $set: Record<string, unknown> }) =>
      Promise.resolve(roomDoc(update.$set)),
  );
  return {
    service,
    session,
    hotelModel,
    roomModel,
    bookingModel,
    connection,
    inventory,
  };
}

describe('RoomsService.listRooms (P-43 rooms list)', () => {
  it('lists the hotel rooms with everReserved and the platform currency', async () => {
    // source: HTL-06 "deletion is allowed only for rooms that have never been reserved" (the
    // flag drives it); the list itself is an extra endpoint: not in source (Q0). PAY-04.
    const { service, roomModel, bookingModel } = setup();
    const reservedRoom = roomDoc({ lastReservedAt: new Date() });
    const listedId = new Types.ObjectId();
    const listedRoom = roomDoc({ _id: listedId, id: String(listedId) });
    const freshId = new Types.ObjectId();
    const freshRoom = roomDoc({ _id: freshId, id: String(freshId) });
    roomModel.find.mockReturnValue(
      chain([reservedRoom, listedRoom, freshRoom]),
    );
    roomModel.countDocuments.mockReturnValue(chain(3));
    bookingModel.distinct.mockReturnValue(chain([listedId]));
    const result = await service.listRooms(String(hotelId), moderator, {
      active: false,
    });
    expect(roomModel.find).toHaveBeenCalledWith({ hotelId, active: false });
    expect(result.items.map((r) => r.everReserved)).toEqual([
      true,
      true,
      false,
    ]);
    expect(result.currency).toBe('EGP');
    expect(result.total).toBe(3);
  });

  it('no active filter lists all rooms; another hotel is 403; unknown or malformed hotel is 404', async () => {
    // source: ACC-13 / HTL-03 "Another hotel -> denied"; 404 for an unknown hotel: not in
    // source (Q0).
    const { service, roomModel, bookingModel, hotelModel } = setup();
    roomModel.find.mockReturnValue(chain([]));
    roomModel.countDocuments.mockReturnValue(chain(0));
    bookingModel.distinct.mockReturnValue(chain([]));
    await service.listRooms(String(hotelId), moderator, {});
    expect(roomModel.find).toHaveBeenCalledWith({ hotelId });
    await expect(
      service.listRooms(String(hotelId), otherModerator, {}),
    ).rejects.toThrow(new ForbiddenException(NOT_YOUR_HOTEL));
    await expect(service.listRooms('bad', moderator, {})).rejects.toThrow(
      new NotFoundException('Hotel not found.'),
    );
    hotelModel.findById.mockReturnValue(chain(null));
    await expect(
      service.listRooms(String(hotelId), moderator, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('RoomsService.updateRoom (HTL-05, HTL-06)', () => {
  it('saves only the sent fields; the new price is not applied to reservations', async () => {
    // source: HTL-05 "edit a room's beds, occupancy, price"; "Price changes do not affect
    // existing reservations": the update touches the room only and never reads reservations.
    const { service, roomModel, bookingModel, inventory, session } = setup();
    const result = await service.updateRoom(
      String(hotelId),
      String(roomId),
      moderator,
      { beds: 3, pricePerNight: 7000 },
    );
    expect(roomModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: roomId },
      { $set: { beds: 3, pricePerNight: 7000 } },
      { new: true, runValidators: true, session },
    );
    expect(result).toMatchObject({
      beds: 3,
      pricePerNight: 7000,
      currency: 'EGP',
    });
    expect(inventory.findTakenNights).not.toHaveBeenCalled();
    expect(bookingModel.exists).not.toHaveBeenCalled();
  });

  it('sending nothing is 400 and no transaction starts', async () => {
    // source: not in source (Q0).
    const { service, connection } = setup();
    await expect(
      service.updateRoom(String(hotelId), String(roomId), moderator, {}),
    ).rejects.toThrow(
      new BadRequestException(
        'Send at least one field to change: beds, maxOccupancy, pricePerNight or active.',
      ),
    );
    expect(connection.transaction).not.toHaveBeenCalled();
  });

  it('deactivating a room with a Confirmed or Pending Payment night from today on is 409 listing the nights', async () => {
    // source: HTL-06 "deactivation ... is rejected if it overlaps any Confirmed or Pending
    // Payment reservation"; message and "from today on" reading: not in source (Q0).
    const { service, roomModel, inventory } = setup();
    inventory.findTakenNights.mockResolvedValue([
      { night: day('2027-03-02') },
      { night: day('2027-03-01') },
      { night: day('2027-03-02') },
    ]);
    await expect(
      service.updateRoom(String(hotelId), String(roomId), moderator, {
        active: false,
      }),
    ).rejects.toThrow(
      new ConflictException(
        'The room cannot be deactivated because it has Confirmed or Pending Payment reservations: 2027-03-01, 2027-03-02.',
      ),
    );
    const [ids, from, to] = inventory.findTakenNights.mock.calls[0] as [
      unknown[],
      Date,
      Date,
    ];
    expect(ids).toEqual([roomId]);
    expect(from.getTime()).toBeLessThanOrEqual(Date.now());
    expect(from.getUTCHours()).toBe(0);
    expect(to).toEqual(day('9999-12-31'));
    expect(roomModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('deactivating a room with no reservations works; an already inactive room is not checked again', async () => {
    // source: HTL-06 scenario 4 "Deactivate room with no Confirmed/Pending reservations ->
    // excluded from search".
    const { service, roomModel, inventory } = setup();
    const result = await service.updateRoom(
      String(hotelId),
      String(roomId),
      moderator,
      { active: false },
    );
    expect(result.active).toBe(false);
    expect(inventory.findTakenNights).toHaveBeenCalledTimes(1);
    roomModel.findOne.mockReturnValue(chain(roomDoc({ active: false })));
    await service.updateRoom(String(hotelId), String(roomId), moderator, {
      active: false,
    });
    expect(inventory.findTakenNights).toHaveBeenCalledTimes(1);
  });

  it('activating a room does not check reservations', async () => {
    // source: HTL-06 only restricts deactivation (reactivation UNSPECIFIED, not in source (Q0)).
    const { service, roomModel, inventory } = setup();
    roomModel.findOne.mockReturnValue(chain(roomDoc({ active: false })));
    await service.updateRoom(String(hotelId), String(roomId), moderator, {
      active: true,
    });
    expect(inventory.findTakenNights).not.toHaveBeenCalled();
  });

  it("another hotel's moderator is 403; a room of another hotel or malformed id is 404", async () => {
    // source: HTL-05 scenario 5 "Another hotel's room -> denied".
    const { service, roomModel } = setup();
    await expect(
      service.updateRoom(String(hotelId), String(roomId), otherModerator, {
        beds: 1,
      }),
    ).rejects.toThrow(new ForbiddenException(NOT_YOUR_HOTEL));
    await expect(
      service.updateRoom(String(hotelId), 'bad', moderator, {
        beds: 1,
      }),
    ).rejects.toThrow(new NotFoundException('Room not found.'));
    roomModel.findOne.mockReturnValue(chain(null));
    await expect(
      service.updateRoom(String(hotelId), String(roomId), moderator, {
        beds: 1,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(roomModel.findOne).toHaveBeenLastCalledWith({
      _id: String(roomId),
      hotelId: String(hotelId),
    });
  });
});

describe('RoomsService.deleteRoom (HTL-06)', () => {
  it('deletes a room that was never reserved, only while lastReservedAt is still null', async () => {
    // source: HTL-06 "deletion is allowed only for rooms that have never been reserved".
    const { service, roomModel, bookingModel, session } = setup();
    bookingModel.exists.mockReturnValue(chain(null));
    const deleteQuery = chain({ deletedCount: 1 });
    roomModel.deleteOne.mockReturnValue(deleteQuery);
    await service.deleteRoom(String(hotelId), String(roomId), moderator);
    expect(roomModel.deleteOne).toHaveBeenCalledWith({
      _id: roomId,
      lastReservedAt: null,
    });
    expect(deleteQuery.session).toHaveBeenCalledWith(session);
    expect(bookingModel.exists).toHaveBeenCalledWith({
      'rooms.roomId': roomId,
    });
  });

  it('a room that was held once (lastReservedAt) is 409 and is not deleted', async () => {
    // source: HTL-06 scenario 7 "Delete a room that has ever been reserved -> rejected"; 409 and
    // message: not in source (Q0).
    const { service, roomModel } = setup();
    roomModel.findOne.mockReturnValue(
      chain(roomDoc({ lastReservedAt: new Date('2027-01-01') })),
    );
    await expect(
      service.deleteRoom(String(hotelId), String(roomId), moderator),
    ).rejects.toThrow(
      new ConflictException(
        'The room has been reserved before and cannot be deleted. Deactivate it instead.',
      ),
    );
    expect(roomModel.deleteOne).not.toHaveBeenCalled();
  });

  it('a room listed by any reservation, even a past or cancelled one, is 409', async () => {
    // source: HTL-06 scenario 7 "(even if past/cancelled)".
    const { service, roomModel, bookingModel } = setup();
    bookingModel.exists.mockReturnValue(chain({ _id: new Types.ObjectId() }));
    await expect(
      service.deleteRoom(String(hotelId), String(roomId), moderator),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(roomModel.deleteOne).not.toHaveBeenCalled();
  });

  it('a hold saved a moment ago (the delete matches nothing) is 409', async () => {
    // source: HTL-06 "never been reserved"; concurrency guard: not in source (Q0).
    const { service, roomModel, bookingModel } = setup();
    bookingModel.exists.mockReturnValue(chain(null));
    roomModel.deleteOne.mockReturnValue(chain({ deletedCount: 0 }));
    await expect(
      service.deleteRoom(String(hotelId), String(roomId), moderator),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("another hotel's moderator is 403 and an unknown room is 404", async () => {
    // source: HTL-06 scenario 8 "Another hotel's room -> denied".
    const { service, roomModel } = setup();
    await expect(
      service.deleteRoom(String(hotelId), String(roomId), otherModerator),
    ).rejects.toThrow(new ForbiddenException(NOT_YOUR_HOTEL));
    roomModel.findOne.mockReturnValue(chain(null));
    await expect(
      service.deleteRoom(String(hotelId), String(roomId), moderator),
    ).rejects.toThrow(new NotFoundException('Room not found.'));
  });
});

describe('RoomsService.updateAvailability (HTL-05, HTL-06)', () => {
  const dto = (action: RoomAvailabilityAction, from: string, to: string) =>
    ({ action, from, to }) as never;
  const run = (s: ReturnType<typeof setup>, body: never) =>
    s.service.updateAvailability(
      String(hotelId),
      String(roomId),
      moderator,
      body,
    );
  const savedSet = (s: ReturnType<typeof setup>) =>
    (s.roomModel.findOneAndUpdate.mock.calls[0] as unknown[])[1];

  describe('remove (HTL-05)', () => {
    it('removing nights in the middle of a bookable range splits it in two', async () => {
      // source: HTL-05 scenario 4 "Remove availability over dates without reservations ->
      // allowed"; both ends of from/to are removed (inclusive: agreed in room.schema.ts, not in
      // source (Q0)).
      const s = setup();
      const result = await run(
        s,
        dto(RoomAvailabilityAction.Remove, '2027-03-04', '2027-03-05'),
      );
      expect(savedSet(s)).toEqual({
        $set: {
          availableRanges: [
            range('2027-03-01', '2027-03-03'),
            range('2027-03-06', '2027-03-10'),
          ],
        },
      });
      expect(result.availableRanges).toEqual([
        { from: '2027-03-01', to: '2027-03-03' },
        { from: '2027-03-06', to: '2027-03-10' },
      ]);
    });

    it('nights with a Confirmed reservation or a hold are 409 and nothing is saved', async () => {
      // source: HTL-05 "availability cannot be removed for dates with confirmed reservations"
      // (a hold is also refused: HTL-06 row, and "Pending Payment" is UNSPECIFIED for HTL-05;
      // not in source (Q0)); message: not in source (Q0).
      const s = setup();
      s.inventory.findTakenNights.mockResolvedValue([
        { night: day('2027-03-05') },
      ]);
      await expect(
        run(s, dto(RoomAvailabilityAction.Remove, '2027-03-04', '2027-03-06')),
      ).rejects.toThrow(
        new ConflictException(
          'These nights have reservations, so nothing was removed: 2027-03-05.',
        ),
      );
      expect(s.inventory.findTakenNights).toHaveBeenCalledWith(
        [roomId],
        day('2027-03-04'),
        day('2027-03-06'),
      );
      expect(s.roomModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('nights that are not bookable at all are 400', async () => {
      // not in source (Q0).
      const s = setup();
      await expect(
        run(s, dto(RoomAvailabilityAction.Remove, '2027-04-01', '2027-04-02')),
      ).rejects.toThrow(
        new BadRequestException(
          'None of these nights are bookable, so nothing was removed.',
        ),
      );
      expect(s.inventory.findTakenNights).not.toHaveBeenCalled();
    });
  });

  describe('block and unblock (HTL-06)', () => {
    it('blocks nights with no reservation, joining touching blocks', async () => {
      // source: HTL-06 scenario 1 "Block a range with no reservations -> blocked"; joining
      // touching blocks: not in source (Q0).
      const s = setup();
      s.roomModel.findOne.mockReturnValue(
        chain(roomDoc({ blockedRanges: [range('2027-03-02', '2027-03-03')] })),
      );
      const result = await run(
        s,
        dto(RoomAvailabilityAction.Block, '2027-03-04', '2027-03-06'),
      );
      expect(savedSet(s)).toEqual({
        $set: { blockedRanges: [range('2027-03-02', '2027-03-06')] },
      });
      expect(result.blockedRanges).toEqual([
        { from: '2027-03-02', to: '2027-03-06' },
      ]);
    });

    it('blocking nights with a Confirmed or Pending Payment reservation is 409 and nothing is saved', async () => {
      // source: HTL-06 scenarios 2 and 3 "Block overlapping a Confirmed / Pending Payment
      // reservation -> rejected"; message: not in source (Q0).
      const s = setup();
      s.inventory.findTakenNights.mockResolvedValue([
        { night: day('2027-03-05') },
        { night: day('2027-03-04') },
      ]);
      await expect(
        run(s, dto(RoomAvailabilityAction.Block, '2027-03-04', '2027-03-06')),
      ).rejects.toThrow(
        new ConflictException(
          'These nights have Confirmed or Pending Payment reservations, so nothing was blocked: 2027-03-04, 2027-03-05.',
        ),
      );
      expect(s.roomModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('unblocking the middle of a block splits it; the nights are not checked against reservations', async () => {
      // source: HTL-06 "unblocking" is UNSPECIFIED: not in source (Q0).
      const s = setup();
      s.roomModel.findOne.mockReturnValue(
        chain(roomDoc({ blockedRanges: [range('2027-03-02', '2027-03-08')] })),
      );
      await run(
        s,
        dto(RoomAvailabilityAction.Unblock, '2027-03-04', '2027-03-05'),
      );
      expect(savedSet(s)).toEqual({
        $set: {
          blockedRanges: [
            range('2027-03-02', '2027-03-03'),
            range('2027-03-06', '2027-03-08'),
          ],
        },
      });
      expect(s.inventory.findTakenNights).not.toHaveBeenCalled();
    });

    it('unblocking nights that are not blocked is 400', async () => {
      // not in source (Q0).
      const s = setup();
      await expect(
        run(s, dto(RoomAvailabilityAction.Unblock, '2027-03-04', '2027-03-05')),
      ).rejects.toThrow(
        new BadRequestException(
          'None of these nights are blocked, so nothing was unblocked.',
        ),
      );
    });
  });

  it('bad dates are 400 before any transaction; another hotel is 403; unknown room is 404', async () => {
    // source: HTL-05/HTL-06 "Another hotel's room -> denied"; date errors: not in source (Q0).
    const s = setup();
    await expect(
      run(s, dto(RoomAvailabilityAction.Block, '2027-03-05', '2027-03-04')),
    ).rejects.toThrow(
      new BadRequestException('Invalid dates: "to" must not be before "from".'),
    );
    await expect(
      run(s, dto(RoomAvailabilityAction.Block, '2027-02-30', '2027-03-04')),
    ).rejects.toThrow(
      new BadRequestException('from is not a valid date: "2027-02-30".'),
    );
    expect(s.connection.transaction).not.toHaveBeenCalled();
    await expect(
      s.service.updateAvailability(
        String(hotelId),
        String(roomId),
        otherModerator,
        dto(RoomAvailabilityAction.Block, '2027-03-04', '2027-03-05'),
      ),
    ).rejects.toThrow(new ForbiddenException(NOT_YOUR_HOTEL));
    s.roomModel.findOne.mockReturnValue(chain(null));
    await expect(
      run(s, dto(RoomAvailabilityAction.Block, '2027-03-04', '2027-03-05')),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
