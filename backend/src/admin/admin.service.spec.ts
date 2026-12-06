import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import {
  AccountStatus,
  BookingStatus,
  ProviderType,
  Role,
} from '../common/enums';
import { AdminService } from './admin.service';

// Sources: Mandatory row 15 (ACC-16) "suspend and reactivate registered users ... Suspended users
// cannot log in, their existing bookings remain valid"; row 16 (ACC-17) "read-only list of all
// flight and hotel bookings (reference, user, provider, dates, amount, status), filterable by
// type, status and date range"; row 91 (GEN-07) "audit log of admin actions (suspensions,
// deletions)"; row 89 (GEN-05) page size 10. Details the sources do not state are labelled
// "not in source (Q0)".

const admin = { id: new Types.ObjectId().toString() } as never;

function chain(result: unknown) {
  const c: Record<string, jest.Mock> = {};
  for (const m of ['sort', 'skip', 'limit', 'lean', 'select']) {
    c[m] = jest.fn(() => c);
  }
  c.exec = jest.fn(() => Promise.resolve(result));
  return c;
}

// A booking model that fails the test if the code touches it.
const untouchedBookings = new Proxy(
  {},
  {
    get: (_t, prop) => () => {
      throw new Error(`booking model must not be used: ${String(prop)}`);
    },
  },
);

describe('AdminService.suspendAccount / reactivateAccount (ACC-16, GEN-07)', () => {
  function build(opts: {
    updated?: Record<string, unknown> | null;
    existing?: Record<string, unknown> | null;
  }) {
    const userModel = {
      findOneAndUpdate: jest.fn(() => ({
        exec: () => Promise.resolve(opts.updated ?? null),
      })),
      findById: jest.fn(() => ({
        exec: () => Promise.resolve(opts.existing ?? null),
      })),
    };
    const sessions = { revokeAllForUser: jest.fn(() => Promise.resolve()) };
    const notifications = { notify: jest.fn(() => Promise.resolve()) };
    const audit = { record: jest.fn(() => Promise.resolve()) };
    const service = new AdminService(
      userModel as never,
      undefined as never,
      sessions as never,
      notifications as never,
      audit as never,
      untouchedBookings as never,
      untouchedBookings as never,
      undefined as never,
    );
    return { service, userModel, sessions, notifications, audit };
  }

  const targetId = new Types.ObjectId();
  const user = (status: AccountStatus) => ({
    _id: targetId,
    name: 'Sam User',
    email: 'sam@example.com',
    role: Role.User,
    status,
    mustChangePassword: false,
  });

  it('sets only an active non-admin account to suspended and returns it', async () => {
    const { service, userModel } = build({
      updated: user(AccountStatus.Suspended),
    });
    const res = await service.suspendAccount(admin, targetId.toString());
    expect(userModel.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: targetId,
        role: { $ne: Role.Admin },
        status: AccountStatus.Active,
      },
      { $set: { status: AccountStatus.Suspended } },
      { new: true },
    );
    expect(res).toEqual({
      id: targetId.toString(),
      name: 'Sam User',
      email: 'sam@example.com',
      role: Role.User,
      status: AccountStatus.Suspended,
      mustChangePassword: false,
    });
  });

  it('writes a suspend_account audit entry for the admin and the target (GEN-07)', async () => {
    const { service, audit } = build({
      updated: user(AccountStatus.Suspended),
    });
    await service.suspendAccount(admin, targetId.toString(), {
      reason: 'abusive content',
    });
    expect(audit.record).toHaveBeenCalledWith({
      adminId: (admin as { id: string }).id,
      action: 'suspend_account',
      targetType: 'account',
      targetId: targetId.toString(),
      details: {
        reason: 'abusive content',
        email: 'sam@example.com',
        role: Role.User,
        previousStatus: AccountStatus.Active,
        newStatus: AccountStatus.Suspended,
      },
    });
  });

  it("never reads or changes the user's bookings: they remain valid (ACC-16)", async () => {
    // untouchedBookings throws if suspendAccount used a booking model
    const { service } = build({ updated: user(AccountStatus.Suspended) });
    await expect(
      service.suspendAccount(admin, targetId.toString()),
    ).resolves.toMatchObject({ status: AccountStatus.Suspended });
  });

  it('ends every session of the suspended account (not in source (Q0), ACC-16 item 7 unspecified)', async () => {
    const { service, sessions } = build({
      updated: user(AccountStatus.Suspended),
    });
    await service.suspendAccount(admin, targetId.toString());
    expect(sessions.revokeAllForUser).toHaveBeenCalledWith(targetId);
  });

  it('tells the suspended user, with the reason when given (not in source (Q0))', async () => {
    const { service, notifications } = build({
      updated: user(AccountStatus.Suspended),
    });
    await service.suspendAccount(admin, targetId.toString(), {
      reason: 'spam',
    });
    expect(notifications.notify).toHaveBeenCalledWith(
      targetId,
      'Account Suspended',
      'Your account has been suspended: spam',
    );
  });

  it('answers 404 for an id that is not a valid object id and does nothing (not in source (Q0))', async () => {
    const { service, userModel, audit } = build({});
    await expect(service.suspendAccount(admin, 'nope')).rejects.toThrow(
      new NotFoundException('Account not found.'),
    );
    expect(userModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('answers 404 when no account has that id (not in source (Q0))', async () => {
    const { service } = build({ updated: null, existing: null });
    await expect(
      service.suspendAccount(admin, targetId.toString()),
    ).rejects.toThrow(new NotFoundException('Account not found.'));
  });

  it('answers 403 and writes no audit entry when the target is an admin (not in source (Q0))', async () => {
    const { service, audit, notifications } = build({
      updated: null,
      existing: { ...user(AccountStatus.Active), role: Role.Admin },
    });
    await expect(
      service.suspendAccount(admin, targetId.toString()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(audit.record).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('answers 409 and writes no audit entry when the account is not active (not in source (Q0))', async () => {
    const { service, audit } = build({
      updated: null,
      existing: user(AccountStatus.Suspended),
    });
    await expect(
      service.suspendAccount(admin, targetId.toString()),
    ).rejects.toThrow(
      new ConflictException(
        'The account is not active (already suspended or deactivated).',
      ),
    );
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('reactivates only a suspended account, clears the login lock and writes a reactivate_account audit entry', async () => {
    const { service, userModel, audit } = build({
      updated: user(AccountStatus.Active),
    });
    const res = await service.reactivateAccount(admin, targetId.toString());
    expect(userModel.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: targetId, status: AccountStatus.Suspended },
      {
        $set: {
          status: AccountStatus.Active,
          failedLoginAttempts: 0,
          lockUntil: null,
        },
      },
      { new: true },
    );
    expect(res.status).toBe(AccountStatus.Active);
    expect(audit.record).toHaveBeenCalledWith({
      adminId: (admin as { id: string }).id,
      action: 'reactivate_account',
      targetType: 'account',
      targetId: targetId.toString(),
      details: {
        reason: undefined,
        email: 'sam@example.com',
        role: Role.User,
        previousStatus: AccountStatus.Suspended,
        newStatus: AccountStatus.Active,
      },
    });
  });

  it('answers 409 when reactivating an account that is not suspended (not in source (Q0))', async () => {
    const { service } = build({
      updated: null,
      existing: user(AccountStatus.Active),
    });
    await expect(
      service.reactivateAccount(admin, targetId.toString()),
    ).rejects.toThrow(new ConflictException('The account is not suspended.'));
  });
});

describe('AdminService.listBookings (ACC-17, GEN-05)', () => {
  const userId = new Types.ObjectId();
  const hotelId = new Types.ObjectId();
  const airlineId = new Types.ObjectId();

  const hotelRow = (createdAt: string) => ({
    _id: new Types.ObjectId(),
    reference: 'HB-111',
    userId,
    hotelId,
    hotelName: 'Nile Hilton',
    checkIn: new Date('2026-12-10T00:00:00.000Z'),
    checkOut: new Date('2026-12-12T00:00:00.000Z'),
    totalAmount: 54000,
    currency: 'EUR',
    status: BookingStatus.Confirmed,
    createdAt: new Date(createdAt),
  });
  const flightRow = (createdAt: string) => ({
    _id: new Types.ObjectId(),
    reference: 'FB-222',
    userId,
    segments: [
      {
        airlineId,
        airlineName: 'Nile Air',
        departureAt: new Date('2026-12-20T08:00:00.000Z'),
        arrivalAt: new Date('2026-12-20T11:30:00.000Z'),
      },
    ],
    totalAmount: 22000,
    currency: 'EUR',
    status: BookingStatus.Cancelled,
    createdAt: new Date(createdAt),
  });

  function build(flights: unknown[], hotels: unknown[]) {
    const flightChain = chain(flights);
    const hotelChain = chain(hotels);
    const flightModel = {
      find: jest.fn(() => flightChain),
      countDocuments: jest.fn(() => ({
        exec: () => Promise.resolve(flights.length),
      })),
    };
    const hotelModel = {
      find: jest.fn(() => hotelChain),
      countDocuments: jest.fn(() => ({
        exec: () => Promise.resolve(hotels.length),
      })),
    };
    const userModel = {
      find: jest.fn(() =>
        chain([{ _id: userId, name: 'Sam User', email: 'sam@example.com' }]),
      ),
    };
    const service = new AdminService(
      userModel as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      flightModel as never,
      hotelModel as never,
      undefined as never,
    );
    return { service, flightModel, hotelModel, hotelChain };
  }

  it('shows a hotel booking with reference, user, provider, dates, amount and status', async () => {
    const { service } = build([], [hotelRow('2026-12-01T00:00:00.000Z')]);
    const res = await service.listBookings({ type: 'hotel' as never });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      type: 'hotel',
      reference: 'HB-111',
      user: {
        id: userId.toString(),
        name: 'Sam User',
        email: 'sam@example.com',
      },
      provider: { id: hotelId.toString(), name: 'Nile Hilton', type: 'hotel' },
      dates: {
        from: '2026-12-10',
        to: '2026-12-12',
        startDate: '2026-12-10',
        endDate: '2026-12-12',
      },
      amount: 54000,
      currency: 'EUR',
      status: BookingStatus.Confirmed,
    });
  });

  it('shows a flight booking with the airline as provider and the first departure to the last arrival as dates', async () => {
    const { service } = build([flightRow('2026-12-01T00:00:00.000Z')], []);
    const res = await service.listBookings({ type: 'flight' as never });
    expect(res.items[0]).toMatchObject({
      type: 'flight',
      reference: 'FB-222',
      provider: {
        id: airlineId.toString(),
        name: 'Nile Air',
        type: 'airline',
      },
      dates: {
        from: '2026-12-20T08:00:00.000Z',
        to: '2026-12-20T11:30:00.000Z',
      },
      amount: 22000,
      status: BookingStatus.Cancelled,
    });
  });

  it('filters flights by the first departure and hotels by check-in over the whole from and to days, and both by status (not in source (Q0): which date)', async () => {
    const { service, flightModel, hotelModel } = build([], []);
    await service.listBookings({
      status: BookingStatus.Confirmed,
      from: '2026-12-01',
      to: '2026-12-31',
    });
    const range = {
      $gte: new Date('2026-12-01T00:00:00.000Z'),
      $lte: new Date('2026-12-31T23:59:59.999Z'),
    };
    expect(flightModel.countDocuments).toHaveBeenCalledWith({
      status: BookingStatus.Confirmed,
      'segments.0.departureAt': range,
    });
    expect(hotelModel.countDocuments).toHaveBeenCalledWith({
      status: BookingStatus.Confirmed,
      checkIn: range,
    });
  });

  it('with type hotel never queries flight bookings', async () => {
    const { service, flightModel } = build([], []);
    await service.listBookings({ type: 'hotel' as never });
    expect(flightModel.find).not.toHaveBeenCalled();
    expect(flightModel.countDocuments).not.toHaveBeenCalled();
  });

  it('merges flights and hotels newest first, page size 10, with the combined total (GEN-05)', async () => {
    const flights = [flightRow('2026-12-03T00:00:00.000Z')];
    const hotels = [hotelRow('2026-12-04T00:00:00.000Z')];
    const { service } = build(flights, hotels);
    const res = await service.listBookings({});
    expect(res.items.map((i) => i.type)).toEqual(['hotel', 'flight']);
    expect(res).toMatchObject({
      page: 1,
      pageSize: 10,
      total: 2,
      totalPages: 1,
    });
  });

  it('returns the second slice of ten on page 2 (GEN-05)', async () => {
    const hotels = Array.from({ length: 12 }, (_, i) =>
      hotelRow(`2026-12-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`),
    );
    const { service } = build([], hotels);
    const res = await service.listBookings({ page: 2 });
    expect(res.items).toHaveLength(2);
    expect(res).toMatchObject({
      page: 2,
      pageSize: 10,
      total: 12,
      totalPages: 2,
    });
  });

  it('rejects from after to with 400 (not in source (Q0))', async () => {
    const { service } = build([], []);
    await expect(
      service.listBookings({ from: '2026-12-05', to: '2026-12-01' }),
    ).rejects.toThrow(
      new BadRequestException('from date must not be after to date'),
    );
  });
});

// Source: Bonus row 11 (BON-01) "admin analytics dashboard showing bookings and revenue per
// provider over a selected period". A flight booking can hold segments of several airlines
// (FLT-10 connections); Khaled's answer Q-G14-1 (2026-12-05): such a booking counts once for EACH
// airline it has a segment on, and its revenue is split by each segment's own fare so the airline
// totals add up to the booking total. Rounding of split cents and the summary counting a booking
// once are not in source (Q0, AUTO-RECOMMENDED in the G36 notes).
describe('AdminService.getAnalytics: a booking with segments on several airlines (BON-01, Q-G14-1)', () => {
  const nileId = new Types.ObjectId();
  const deltaId = new Types.ObjectId();
  const airlines = [
    { _id: nileId, name: 'Nile Air' },
    { _id: deltaId, name: 'Delta Wings' },
  ];
  const seg = (
    airlineId: Types.ObjectId,
    airlineName: string,
    fare: number,
  ) => ({
    airlineId,
    airlineName,
    fare,
    departureAt: new Date('2026-12-20T08:00:00.000Z'),
  });
  const booking = (
    segments: ReturnType<typeof seg>[],
    totalAmount: number,
    status = BookingStatus.Confirmed,
  ) => ({
    _id: new Types.ObjectId(),
    segments,
    totalAmount,
    currency: 'USD',
    status,
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
  });

  function build(flights: unknown[], listed = airlines) {
    const connection = {
      db: {
        // Hotels: none in this test (the hotel seed list is empty).
        collection: (name: string) => ({
          find: () => ({
            project: () => ({
              toArray: () => Promise.resolve(name === 'airlines' ? listed : []),
            }),
          }),
        }),
      },
    };
    const flightModel = { find: jest.fn(() => chain(flights)) };
    return new AdminService(
      undefined as never,
      connection as never,
      undefined as never,
      undefined as never,
      undefined as never,
      flightModel as never,
      { find: jest.fn(() => chain([])) } as never,
      undefined as never,
    );
  }
  const item = (
    providerId: Types.ObjectId,
    providerName: string,
    counts: Partial<Record<string, number>>,
  ) => ({
    providerId: providerId.toString(),
    providerName,
    providerType: ProviderType.Airline,
    totalBookings: 0,
    confirmedBookings: 0,
    completedBookings: 0,
    cancelledBookings: 0,
    pendingBookings: 0,
    totalRevenue: 0,
    currency: 'USD',
    ...counts,
  });

  it('counts the booking once for each airline and splits its revenue by segment fare', async () => {
    // Nile Air fare 30000 + Delta Wings fare 10000 for one passenger: 40000 in total.
    const service = build([
      booking(
        [seg(nileId, 'Nile Air', 30000), seg(deltaId, 'Delta Wings', 10000)],
        40000,
      ),
    ]);
    const res = await service.getAnalytics({ type: ProviderType.Airline });
    expect(res.items).toEqual([
      item(nileId, 'Nile Air', {
        totalBookings: 1,
        confirmedBookings: 1,
        totalRevenue: 30000,
      }),
      item(deltaId, 'Delta Wings', {
        totalBookings: 1,
        confirmedBookings: 1,
        totalRevenue: 10000,
      }),
    ]);
  });

  it('the summary counts the booking once and its revenue adds up to the booking total', async () => {
    const service = build([
      booking(
        [seg(nileId, 'Nile Air', 30000), seg(deltaId, 'Delta Wings', 10000)],
        40000,
      ),
    ]);
    const res = await service.getAnalytics({ type: ProviderType.Airline });
    expect(res.summary).toMatchObject({
      totalBookings: 1,
      confirmedBookings: 1,
      totalRevenue: 40000,
    });
  });

  it('splits a total that is not a multiple of the fares by fare share, rounded, and the parts add up', async () => {
    // Fares 10000 + 20000 with a 1-cent extra (e.g. a baggage fee): 10001 in total.
    // Nile Air 10001 * 1/3 = 3333.67 -> 3334; Delta Wings gets the rest, 6667.
    const service = build([
      booking(
        [seg(nileId, 'Nile Air', 10000), seg(deltaId, 'Delta Wings', 20000)],
        10001,
      ),
    ]);
    const res = await service.getAnalytics({ type: ProviderType.Airline });
    const revenue = Object.fromEntries(
      res.items.map((p) => [p.providerName, p.totalRevenue]),
    );
    expect(revenue).toEqual({ 'Nile Air': 3334, 'Delta Wings': 6667 });
    expect(res.summary.totalRevenue).toBe(10001);
  });

  it('two segments on the same airline count as one booking for it, with both fares', async () => {
    const service = build([
      booking(
        [
          seg(nileId, 'Nile Air', 10000),
          seg(deltaId, 'Delta Wings', 5000),
          seg(nileId, 'Nile Air', 15000),
        ],
        30000,
      ),
    ]);
    const res = await service.getAnalytics({ type: ProviderType.Airline });
    expect(res.items).toEqual([
      item(nileId, 'Nile Air', {
        totalBookings: 1,
        confirmedBookings: 1,
        totalRevenue: 25000,
      }),
      item(deltaId, 'Delta Wings', {
        totalBookings: 1,
        confirmedBookings: 1,
        totalRevenue: 5000,
      }),
    ]);
  });

  it('filtered by the second airline, the booking shows with that airline share only', async () => {
    const service = build(
      [
        booking(
          [seg(nileId, 'Nile Air', 30000), seg(deltaId, 'Delta Wings', 10000)],
          40000,
        ),
      ],
      [airlines[1]],
    );
    const res = await service.getAnalytics({ providerId: deltaId.toString() });
    expect(res.items).toEqual([
      item(deltaId, 'Delta Wings', {
        totalBookings: 1,
        confirmedBookings: 1,
        totalRevenue: 10000,
      }),
    ]);
    expect(res.summary).toMatchObject({
      totalBookings: 1,
      totalRevenue: 10000,
    });
  });

  it('a cancelled booking counts as cancelled for each airline and brings no revenue', async () => {
    const service = build([
      booking(
        [seg(nileId, 'Nile Air', 30000), seg(deltaId, 'Delta Wings', 10000)],
        40000,
        BookingStatus.Cancelled,
      ),
    ]);
    const res = await service.getAnalytics({ type: ProviderType.Airline });
    expect(
      res.items.map((p) => [
        p.providerName,
        p.cancelledBookings,
        p.totalRevenue,
      ]),
    ).toEqual([
      ['Delta Wings', 1, 0],
      ['Nile Air', 1, 0],
    ]);
    expect(res.summary).toMatchObject({
      totalBookings: 1,
      cancelledBookings: 1,
      totalRevenue: 0,
    });
  });
});

describe('AdminService.listProviders: created date (ACC-15)', () => {
  // Source: .claude/m2/MILESTONE2_FRONTEND_SPEC.md line 491, GET /api/admin/providers returns
  // createdAt for each provider (P-50 Providers table, ACC-15). A provider stored without
  // createdAt (inserted straight into the database) gets the creation time kept in its ObjectId
  // (team leader, popup 6 Dec 2026), so the page never receives an empty date.
  function build(providers: Record<string, unknown>[]) {
    const cursor: Record<string, jest.Mock> = {};
    for (const m of ['sort', 'skip', 'limit'])
      cursor[m] = jest.fn(() => cursor);
    cursor.toArray = jest.fn(() => Promise.resolve(providers));
    const collection = {
      find: jest.fn(() => cursor),
      countDocuments: jest.fn(() => Promise.resolve(providers.length)),
    };
    const connection = { collection: jest.fn(() => collection) };
    const userModel = { find: jest.fn(() => chain([])) };
    return new AdminService(
      userModel as never,
      connection as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
    );
  }

  it('uses the time in the id when an airline has no createdAt', async () => {
    const id = new Types.ObjectId('665f00000000000000000001');
    const service = build([{ _id: id, name: 'Example Airways', code: 'EA' }]);
    const result = await service.listProviders({
      type: ProviderType.Airline,
    });
    expect(result.items[0].createdAt).toEqual(
      new Date('2024-06-04T11:52:32.000Z'),
    );
  });

  it('keeps the stored createdAt when there is one', async () => {
    const stored = new Date('2026-11-12T10:00:00.000Z');
    const service = build([
      {
        _id: new Types.ObjectId('665f00000000000000000002'),
        name: 'Cairo Inn',
        createdAt: stored,
      },
    ]);
    const result = await service.listProviders({
      type: ProviderType.Hotel,
    });
    expect(result.items[0].createdAt).toEqual(stored);
  });
});
