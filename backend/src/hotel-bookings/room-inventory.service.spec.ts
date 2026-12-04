import { Types } from 'mongoose';
import { RoomInventoryService } from './room-inventory.service';
import { RoomNightStatus } from './schemas/room-night.schema';

// Source: Mandatory row 50 (HTL-18) "hold all selected rooms together ... If any room overlaps a
// Confirmed reservation, an unexpired hold or a blocked range, the whole request is rejected and
// nothing is held. If payment does not succeed within the hold ... the rooms are released.";
// row 49 (HTL-17) "set the reservation (all its rooms) to Confirmed"; row 52 (HTL-21) "all its
// rooms are released for those dates"; GEN-11 (expired holds do not block).
describe('RoomInventoryService', () => {
  const session = { id: 'session' } as never;
  const bookingId = new Types.ObjectId();
  const hotelId = new Types.ObjectId();
  const roomA = new Types.ObjectId();
  const roomB = new Types.ObjectId();
  const night1 = new Date('2027-03-01T00:00:00.000Z');
  const night2 = new Date('2027-03-02T00:00:00.000Z');
  const now = new Date('2027-02-01T10:00:00.000Z');
  const expiresAt = new Date('2027-02-01T10:10:00.000Z');

  let model: {
    deleteMany: jest.Mock;
    insertMany: jest.Mock;
    updateMany: jest.Mock;
    find: jest.Mock;
  };
  let service: RoomInventoryService;

  beforeEach(() => {
    model = {
      deleteMany: jest.fn().mockResolvedValue({}),
      insertMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
      find: jest.fn(),
    };
    service = new RoomInventoryService(model as never);
  });

  describe('hold (HTL-18)', () => {
    const hold = () => ({
      bookingId,
      hotelId,
      roomIds: [roomA, roomB],
      nights: [night1, night2],
      expiresAt,
      now,
    });

    it('takes every night of every room, as Held, until the hold expires', async () => {
      await service.hold(hold(), session);
      const [docs, options] = model.insertMany.mock.calls[0] as [
        unknown[],
        unknown,
      ];
      expect(docs).toHaveLength(4);
      expect(docs).toEqual(
        expect.arrayContaining([
          {
            roomId: roomA,
            hotelId,
            night: night1,
            bookingId,
            status: RoomNightStatus.Held,
            expiresAt,
          },
          {
            roomId: roomB,
            hotelId,
            night: night2,
            bookingId,
            status: RoomNightStatus.Held,
            expiresAt,
          },
        ]),
      );
      expect(options).toEqual({ session });
    });

    it('first removes only ended Held nights of these rooms inside the stay (GEN-11)', async () => {
      await service.hold(hold(), session);
      expect(model.deleteMany).toHaveBeenCalledWith(
        {
          roomId: { $in: [roomA, roomB] },
          night: { $gte: night1, $lte: night2 },
          status: RoomNightStatus.Held,
          expiresAt: { $lte: now },
        },
        { session },
      );
      expect(model.deleteMany.mock.invocationCallOrder[0]).toBeLessThan(
        model.insertMany.mock.invocationCallOrder[0],
      );
    });

    it('lets the duplicate-key error reach the caller so the whole request is rejected', async () => {
      const duplicate = Object.assign(new Error('E11000'), { code: 11000 });
      model.insertMany.mockRejectedValue(duplicate);
      await expect(service.hold(hold(), session)).rejects.toBe(duplicate);
    });
  });

  describe('convertHeldToBooked (HTL-17)', () => {
    it("turns the reservation's Held nights into Booked with no expiry and returns true when all 2 were held", async () => {
      model.updateMany.mockResolvedValue({ modifiedCount: 2 });
      await expect(
        service.convertHeldToBooked(bookingId, 2, session),
      ).resolves.toBe(true);
      expect(model.updateMany).toHaveBeenCalledWith(
        { bookingId, status: RoomNightStatus.Held },
        { $set: { status: RoomNightStatus.Booked, expiresAt: null } },
        { session },
      );
    });

    it('returns false when fewer nights than expected were still held', async () => {
      model.updateMany.mockResolvedValue({ modifiedCount: 1 });
      await expect(
        service.convertHeldToBooked(bookingId, 2, session),
      ).resolves.toBe(false);
    });

    it('returns false when more nights than expected were changed', async () => {
      model.updateMany.mockResolvedValue({ modifiedCount: 3 });
      await expect(
        service.convertHeldToBooked(bookingId, 2, session),
      ).resolves.toBe(false);
    });
  });

  it('releaseHeld frees only the Held nights of that reservation (hold expired, HTL-18)', async () => {
    await service.releaseHeld(bookingId, session);
    expect(model.deleteMany).toHaveBeenCalledWith(
      { bookingId, status: RoomNightStatus.Held },
      { session },
    );
  });

  it('releaseBooked frees only the Booked nights of that reservation (cancel, HTL-21)', async () => {
    await service.releaseBooked(bookingId, session);
    expect(model.deleteMany).toHaveBeenCalledWith(
      { bookingId, status: RoomNightStatus.Booked },
      { session },
    );
  });

  describe('findTakenNights (HTL-11, HTL-15, HTL-06, HTL-08)', () => {
    it('asks for Booked nights and unexpired Held nights of the rooms inside the range', async () => {
      const lean = jest.fn().mockResolvedValue(['row']);
      const select = jest.fn().mockReturnValue({ lean });
      model.find.mockReturnValue({ select });
      const result = await service.findTakenNights(
        [roomA.toString()],
        night1,
        night2,
        now,
      );
      expect(result).toEqual(['row']);
      expect(model.find).toHaveBeenCalledWith({
        roomId: { $in: [roomA] },
        night: { $gte: night1, $lte: night2 },
        $or: [
          { status: RoomNightStatus.Booked },
          { status: RoomNightStatus.Held, expiresAt: { $gt: now } },
        ],
      });
    });
  });
});
