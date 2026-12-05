// System tests (Phase 6, branch test/ACC-admin-system): admin password reset, moderators,
// account list filters, suspension effects, deactivated providers, admin bookings, analytics,
// reports, audit log and the email copy of notifications.
// Expected results come from the Excel sheet "Mandatory" (row in brackets) and the project
// description sections 6.1, 6.6, 6.7, 8.1 and 8.2. Details the sources do not state are marked
// "not in source (Q0)" (01-questions.md Q0: free choice, consistent).
import { MailService } from '../../src/mail/mail.service';
import { HotelBookingLifecycleService } from '../../src/hotel-bookings/hotel-booking-lifecycle.service';
import { Account, PASSWORD, TestApp, day, unique } from '../support/harness';
import {
  adult,
  airlineWithModerator,
  bookableFlight,
  hotelWithModerator,
  addRoom,
  notifications,
  payAndConfirm,
} from '../support/scenarios';

describe('Admin: accounts, providers, bookings, analytics, reports, audit log, emails', () => {
  const t = new TestApp();
  const sent: { to: string; subject: string; text: string }[] = [];
  let reader: Account;
  beforeAll(async () => {
    await t.start();
    const mail = t.service(MailService);
    const original = mail.sendMail.bind(mail);
    jest.spyOn(mail, 'sendMail').mockImplementation(async (message) => {
      sent.push(message);
      return original(message);
    });
    reader = await t.user('Ramy Reader');
  });
  afterAll(() => t.stop());

  const TEMP = 'Temp0rary!x';
  const holdFlight = (account: Account, flightId: string) =>
    account.client.post('/api/flight-bookings/hold', {
      segments: [{ flightId, cabinClass: 'economy' }],
      passengers: [adult()],
    });
  const bookRoom = (
    account: Account,
    hotelId: string,
    roomId: string,
    checkIn: number,
    checkOut: number,
  ) =>
    account.client.post('/api/hotel-bookings', {
      hotelId,
      checkIn: day(checkIn),
      checkOut: day(checkOut),
      rooms: [{ roomId, adults: 1 }],
    });
  const auditEntries = async (
    action: string,
    query: Record<string, any> = {},
  ) =>
    (
      await (
        await t.admin()
      ).get('/api/admin/audit-logs', {
        query: { action, ...query },
      })
    ).body;

  describe('ACC-07a reset a moderator password (Mandatory row 6), GEN-07 audit entry (row 91)', () => {
    // source: ACC-07a "reset a user's or moderator's password to a temporary password. The account
    // must set a new password that meets the password rules at its next login."
    it.each(['airline_moderator', 'hotel_moderator'] as const)(
      'resets the password of a %s: old password and session stop working, the temporary one forces a change',
      async (role) => {
        const admin = await t.admin();
        const provider =
          role === 'airline_moderator' ? await t.airline() : await t.hotel();
        const moderator = await t.moderator(role, provider.id);
        const reset = await admin.post(
          `/api/admin/users/${moderator.id}/reset-password`,
          { temporaryPassword: TEMP },
        );
        expect(reset.status).toBe(200);
        expect(reset.body).toMatchObject({
          id: moderator.id,
          mustChangePassword: true,
        });
        expect((await moderator.client.get('/api/auth/me')).status).toBe(401);
        expect(
          (
            await t.guest().post('/api/auth/login', {
              email: moderator.email,
              password: PASSWORD,
            })
          ).status,
        ).toBe(401);
        const client = t.guest();
        const login = await client.post('/api/auth/login', {
          email: moderator.email,
          password: TEMP,
        });
        expect(login.status).toBe(200);
        expect(login.body).toMatchObject({ role, mustChangePassword: true });
        expect(
          (
            await client.patch('/api/auth/change-password', {
              currentPassword: TEMP,
              newPassword: 'weak',
            })
          ).status,
        ).toBe(400);
        expect(
          (
            await client.patch('/api/auth/change-password', {
              currentPassword: TEMP,
              newPassword: 'Fresh1234',
            })
          ).status,
        ).toBe(200);
        expect((await client.get('/api/auth/me')).body.mustChangePassword).toBe(
          false,
        );
      },
    );

    // source: ACC-07a names "a user's or moderator's password" only; resetting an admin is not in
    // source (Q0): the code answers 403, pinned here.
    it('an admin account cannot be reset: 403 and its password keeps working (not in source, Q0)', async () => {
      const admin = await t.admin();
      const adminId = (await admin.get('/api/auth/me')).body.id as string;
      const res = await admin.post(
        `/api/admin/users/${adminId}/reset-password`,
        {
          temporaryPassword: TEMP,
        },
      );
      expect(res.status).toBe(403);
      expect(res.body.message).toBe(
        "Only a registered user's or a moderator's password can be reset",
      );
      expect(
        (
          await t.guest().post('/api/auth/login', {
            email: process.env.ADMIN_EMAIL,
            password: process.env.ADMIN_PASSWORD,
          })
        ).status,
      ).toBe(200);
    });

    // source: GEN-07 "keep an audit log of admin actions"; whether a reset is logged is not stated
    // (Q0, scenario 6 of GEN-07): the reset_password entry is pinned.
    it('GEN-07: the reset is in the audit log with the admin, the account and the target type (not in source, Q0)', async () => {
      const admin = await t.admin();
      const adminId = (await admin.get('/api/auth/me')).body.id as string;
      const target = await t.user('Audit Reset');
      await admin.post(`/api/admin/users/${target.id}/reset-password`, {
        temporaryPassword: TEMP,
      });
      const log = await auditEntries('reset_password');
      const entry = (log.items as any[]).find((e) => e.targetId === target.id);
      expect(entry).toMatchObject({
        action: 'reset_password',
        targetType: 'account',
        targetId: target.id,
      });
      expect(JSON.stringify(entry)).toContain(adminId);
      expect(JSON.stringify(entry)).not.toContain(TEMP);
    });
  });

  describe('ACC-13 hotel moderator (Mandatory row 12)', () => {
    // source: ACC-13 "create a hotel or airline moderator account (name, email, role) linked to
    // exactly one hotel or airline"; the matrix scenario 4: a role/provider mismatch is rejected.
    // The 404 status for a mismatch or an unknown provider is not in source (Q0).
    it('creates a hotel moderator linked to one hotel; an airline id or an unknown id is refused with 404', async () => {
      const admin = await t.admin();
      const hotel = await t.hotel();
      const airline = await t.airline();
      const email = `${unique('hmod')}@example.com`;
      const body = {
        name: 'Hana Hotelier',
        email,
        role: 'hotel_moderator',
        providerId: hotel.id,
        temporaryPassword: TEMP,
      };
      const created = await admin.post('/api/admin/moderators', body);
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        name: 'Hana Hotelier',
        email,
        role: 'hotel_moderator',
        hotelId: hotel.id,
        mustChangePassword: true,
      });
      expect(created.body.airlineId).toBeUndefined();
      const refused = [airline.id, '000000000000000000000000'];
      for (const providerId of refused) {
        const res = await admin.post('/api/admin/moderators', {
          ...body,
          email: `${unique('hmod')}@example.com`,
          providerId,
        });
        expect(res.status).toBe(404);
      }
      // The same for an airline moderator with an unknown id.
      const unknownAirline = await admin.post('/api/admin/moderators', {
        ...body,
        email: `${unique('amod')}@example.com`,
        role: 'airline_moderator',
        providerId: '000000000000000000000000',
      });
      expect(unknownAirline.status).toBe(404);
    });
  });

  describe('ACC-14 accounts list (Mandatory row 13)', () => {
    // source: ACC-14 "filter by role and status". The status values suspended/active are those of
    // the account list rows (ACC-16 suspend/reactivate).
    it('filters by status: a suspended account is in status=suspended and not in status=active, an active one the other way round', async () => {
      const admin = await t.admin();
      const word = unique('stat');
      const suspended = await t.user(`Sus ${word}`);
      const active = await t.user(`Act ${word}`);
      await admin.patch(`/api/admin/accounts/${suspended.id}/suspend`, {});
      const ids = async (status: string) =>
        (
          (
            await admin.get('/api/admin/accounts', {
              query: { search: word, status },
            })
          ).body.items as any[]
        ).map((a) => a.id);
      expect(await ids('suspended')).toEqual([suspended.id]);
      expect(await ids('active')).toEqual([active.id]);
      const row = (
        await admin.get('/api/admin/accounts', {
          query: { search: word, status: 'suspended' },
        })
      ).body.items[0];
      expect(row.status).toBe('suspended');
      expect(
        (
          await admin.get('/api/admin/accounts', {
            query: { search: word, status: 'banned' },
          })
        ).status,
      ).toBe(400);
    });

    // source: ACC-14 "paginated list"; matrix scenario 8 "pages beyond the last -> empty page";
    // GEN-05 page size 10 (matrix GEN-07 scenario 5). Self-contained: creates its own accounts
    // (F-t-admin-7: the older test needs accounts of earlier tests).
    it('pages of 10: 11 new accounts give a second page and a page beyond the last is empty', async () => {
      const admin = await t.admin();
      for (let i = 0; i < 11; i++) await t.user(`Pager ${i}`);
      const first = await admin.get('/api/admin/accounts');
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ page: 1, pageSize: 10 });
      expect(first.body.items).toHaveLength(10);
      expect(first.body.total).toBeGreaterThanOrEqual(11);
      const second = await admin.get('/api/admin/accounts', {
        query: { page: 2 },
      });
      expect(second.body.page).toBe(2);
      expect(second.body.items.length).toBeGreaterThanOrEqual(1);
      const beyond = await admin.get('/api/admin/accounts', {
        query: { page: first.body.totalPages + 1 },
      });
      expect(beyond.status).toBe(200);
      expect(beyond.body.items).toEqual([]);
    });
  });

  describe('ACC-16 suspended user (Mandatory row 15)', () => {
    // source: ACC-16 "their existing bookings remain valid, and their content stays visible unless
    // hidden through GEN-10"; matrix scenario 4 "content hidden through GEN-10 stays hidden
    // regardless"; GEN-10 "Hidden content is visible only to its author and admins".
    it('a Confirmed flight booking stays Confirmed and hidden content stays hidden while visible content stays visible', async () => {
      const admin = await t.admin();
      const airline = await airlineWithModerator(t);
      const flight = await bookableFlight(airline, { inDays: 50 });
      const owner = await t.user('Suspended Owner');
      const held = await holdFlight(owner, flight.id);
      expect(held.status).toBe(201);
      const bookingId = held.body.id as string;
      await payAndConfirm(t, owner.client, 'flight', bookingId);
      const open = await owner.client.post('/api/posts', {
        title: `Visible ${unique('v')}`,
        body: 'Stays visible.',
        status: 'published',
      });
      const hidden = await owner.client.post('/api/posts', {
        title: `Hidden ${unique('h')}`,
        body: 'Hidden by the admin.',
        status: 'published',
      });
      expect(
        (
          await admin.patch(`/api/admin/content/post/${hidden.body.id}/hide`, {
            reason: 'Spam',
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await admin.patch(`/api/admin/accounts/${owner.id}/suspend`, {
            reason: 'Abusive content',
          })
        ).status,
      ).toBe(200);
      // The booking is still Confirmed, seen by the admin and in the database.
      const rows = await admin.get('/api/admin/bookings', {
        query: { type: 'flight', status: 'confirmed' },
      });
      expect(
        (rows.body.items as any[]).find((b) => b.id === bookingId),
      ).toMatchObject({ status: 'confirmed', user: { id: owner.id } });
      expect(
        (
          await t
            .collection('flightbookings')
            .findOne({ _id: t.oid(bookingId) })
        )?.status,
      ).toBe('confirmed');
      // Content: the visible post stays visible, the hidden one stays hidden for guests, other
      // users and the suspended author (who cannot log in), and open for the admin.
      expect((await t.guest().get(`/api/posts/${open.body.id}`)).status).toBe(
        200,
      );
      expect((await t.guest().get(`/api/posts/${hidden.body.id}`)).status).toBe(
        404,
      );
      expect(
        (await reader.client.get(`/api/posts/${hidden.body.id}`)).status,
      ).toBe(404);
      expect((await admin.get(`/api/posts/${hidden.body.id}`)).status).toBe(
        200,
      );
      // After the reactivation the booking is still Confirmed and the hidden post still hidden.
      await admin.patch(`/api/admin/accounts/${owner.id}/reactivate`, {});
      expect(
        (
          await t
            .collection('flightbookings')
            .findOne({ _id: t.oid(bookingId) })
        )?.status,
      ).toBe('confirmed');
      expect((await t.guest().get(`/api/posts/${hidden.body.id}`)).status).toBe(
        404,
      );
    });
  });

  describe('ACC-15 deactivated providers cannot be booked (Mandatory row 14)', () => {
    // source: ACC-15 "A deactivated provider's listings are hidden from search and cannot be
    // booked"; matrix scenarios 3, 4 and 6 (reactivated -> bookable). The refusal status codes and
    // messages are not in source (Q0).
    it('a flight of a deactivated airline cannot be held; after reactivation it can', async () => {
      const admin = await t.admin();
      const airline = await airlineWithModerator(t);
      const flight = await bookableFlight(airline, { inDays: 55 });
      await admin.patch(
        `/api/admin/providers/airline/${airline.airlineId}/deactivate`,
        {},
      );
      const refused = await holdFlight(reader, flight.id);
      expect(refused.status).toBe(409);
      expect(refused.body.message).toBe(
        'The flight belongs to an inactive airline.',
      );
      await admin.patch(
        `/api/admin/providers/airline/${airline.airlineId}/reactivate`,
        {},
      );
      expect((await holdFlight(reader, flight.id)).status).toBe(201);
    });

    it('a room of a deactivated hotel cannot be held; after reactivation it can', async () => {
      const admin = await t.admin();
      const hotel = await hotelWithModerator(t);
      const room = await addRoom(hotel);
      await admin.patch(
        `/api/admin/providers/hotel/${hotel.hotelId}/deactivate`,
        {},
      );
      const refused = await bookRoom(reader, hotel.hotelId, room.id, 20, 22);
      expect(refused.status).toBe(404);
      expect(refused.body.message).toBe('Hotel not found.');
      await admin.patch(
        `/api/admin/providers/hotel/${hotel.hotelId}/reactivate`,
        {},
      );
      expect(
        (await bookRoom(reader, hotel.hotelId, room.id, 20, 22)).status,
      ).toBe(201);
    });
  });

  describe('Spec 8.2 rows 15-20: admin routes refuse non-admins and guests', () => {
    // source: PDF 8.2 admin endpoints; Mandatory rows 14/15 matrix scenario "Non-admin -> denied".
    // 403 for a non-admin and 401 for a guest are the harness-wide convention (not in source, Q0).
    it('suspend, reactivate, deactivate, reactivate provider, bookings, analytics, reports and audit log', async () => {
      const victim = await t.user('Safe Victim');
      const airline = await airlineWithModerator(t);
      const hotel = await t.hotel();
      const id = '000000000000000000000000';
      const calls: [string, string][] = [
        ['patch', `/api/admin/accounts/${victim.id}/suspend`],
        ['patch', `/api/admin/accounts/${victim.id}/reactivate`],
        [
          'patch',
          `/api/admin/providers/airline/${airline.airlineId}/deactivate`,
        ],
        [
          'patch',
          `/api/admin/providers/airline/${airline.airlineId}/reactivate`,
        ],
        ['patch', `/api/admin/providers/hotel/${hotel.id}/deactivate`],
        ['patch', `/api/admin/providers/hotel/${hotel.id}/reactivate`],
        ['get', '/api/admin/providers'],
        ['get', '/api/admin/bookings'],
        ['get', '/api/admin/analytics'],
        ['get', '/api/admin/reports'],
        ['patch', `/api/admin/reports/${id}`],
        ['delete', `/api/admin/content/post/${id}`],
        ['get', '/api/admin/audit-logs'],
        ['get', '/api/admin/accounts'],
      ];
      for (const [method, path] of calls) {
        for (const [who, client, status] of [
          ['user', reader.client, 403],
          ['moderator', airline.moderator.client, 403],
          ['guest', t.guest(), 401],
        ] as const) {
          const res = await (client as any)[method](
            path,
            method === 'patch' ? {} : undefined,
          );
          expect([who, method, path, res.status]).toEqual([
            who,
            method,
            path,
            status,
          ]);
        }
      }
      // Nothing happened to the victim, the airline or the hotel.
      const admin = await t.admin();
      const listed = await admin.get('/api/admin/accounts', {
        query: { search: victim.email },
      });
      expect(listed.body.items[0].status).toBe('active');
      expect(
        (await t.guest().get(`/api/airlines/${airline.airlineId}`)).status,
      ).toBe(200);
      expect((await t.guest().get(`/api/hotels/${hotel.id}`)).status).toBe(200);
    });
  });

  describe('ACC-17 admin bookings list (Mandatory row 16)', () => {
    // source: ACC-17 "read-only list of all flight and hotel bookings (reference, user, provider,
    // dates, amount, status), filterable by type, status and date range". Which date the range
    // uses (check-in of a hotel booking here) and the date format of the row are not in source (Q0).
    it('a hotel booking row has reference, user, provider, dates, amount and status; a date range outside it excludes it', async () => {
      const admin = await t.admin();
      const hotel = await hotelWithModerator(t);
      const room = await addRoom(hotel, { pricePerNight: 10000 });
      const guest = await t.user('Row Guest');
      const booking = await bookRoom(guest, hotel.hotelId, room.id, 15, 17);
      expect(booking.status).toBe(201);
      const confirmed = (
        await payAndConfirm(t, guest.client, 'hotel', booking.body.id as string)
      ).booking;
      const find = async (query: Record<string, string>) =>
        (
          (await admin.get('/api/admin/bookings', { query })).body
            .items as any[]
        ).find((b) => b.id === booking.body.id);
      const row = await find({
        type: 'hotel',
        status: 'confirmed',
        from: day(15),
        to: day(15),
      });
      expect(row).toMatchObject({
        id: booking.body.id,
        type: 'hotel',
        reference: confirmed.reference,
        user: { id: guest.id, email: guest.email },
        provider: { id: hotel.hotelId, name: hotel.name, type: 'hotel' },
        dates: { from: day(15), to: day(17) },
        amount: 20000,
        status: 'confirmed',
      });
      expect(
        await find({ type: 'hotel', from: day(16), to: day(30) }),
      ).toBeUndefined();
      expect(
        await find({ type: 'hotel', from: day(1), to: day(14) }),
      ).toBeUndefined();
      expect(
        await find({ type: 'flight', from: day(15), to: day(15) }),
      ).toBeUndefined();
      expect(
        await find({ type: 'hotel', status: 'cancelled' }),
      ).toBeUndefined();
    });
  });

  describe('BON-01 analytics for one airline (Bonus row 11)', () => {
    // source: BON-01 "admin analytics dashboard showing bookings and revenue per provider over a
    // selected period". One airline, one flight with one segment. The period of a booking is its
    // creation date by default, the field names and the invalid-period 400 are not in source (Q0).
    it('shows bookings and revenue of an airline: a Confirmed booking brings its fare, an unpaid hold none', async () => {
      const admin = await t.admin();
      const airline = await airlineWithModerator(t);
      const flight = await bookableFlight(
        airline,
        { inDays: 45 },
        { price: 20000 },
      );
      const account = await t.user('Flyer');
      const paid = await holdFlight(account, flight.id);
      await payAndConfirm(t, account.client, 'flight', paid.body.id as string);
      expect((await holdFlight(account, flight.id)).status).toBe(201);
      const res = await admin.get('/api/admin/analytics', {
        query: { providerId: airline.airlineId, from: day(0), to: day(0) },
      });
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({
        providerId: airline.airlineId,
        providerType: 'airline',
        totalBookings: 2,
        confirmedBookings: 1,
        pendingBookings: 1,
        totalRevenue: 20000,
        currency: 'USD',
      });
      const earlier = await admin.get('/api/admin/analytics', {
        query: { providerId: airline.airlineId, from: day(-10), to: day(-1) },
      });
      expect(earlier.body.items[0]).toMatchObject({
        totalBookings: 0,
        totalRevenue: 0,
      });
    });

    it('a period that starts after it ends is refused with 400; a guest gets 401 (400 not in source, Q0)', async () => {
      const admin = await t.admin();
      const bad = await admin.get('/api/admin/analytics', {
        query: { from: day(1), to: day(0) },
      });
      expect(bad.status).toBe(400);
      expect(bad.body.message).toBe('from date must not be after to date');
      expect((await t.guest().get('/api/admin/analytics')).status).toBe(401);
    });
  });

  describe('GEN-09 reports (row 93), GEN-10 moderation (row 94)', () => {
    const report = (
      account: Account,
      contentType: string,
      contentId: string,
      reason = 'Spam',
    ) =>
      account.client.post('/api/reports', { contentType, contentId, reason });
    const newPost = async (account: Account) => {
      const res = await account.client.post('/api/posts', {
        title: `Post ${unique('p')}`,
        body: 'A long story about a trip.',
        status: 'published',
      });
      return res.body as { id: string };
    };

    // source: GEN-09 "report a post, comment, review or itinerary with a reason": matrix scenarios 2
    // and 4. The response fields are not in source (Q0).
    it('a comment and a public itinerary are reported with their reason and an open status', async () => {
      const author = await t.user('Report Author');
      const mine = await newPost(author);
      const commented = await reader.client.post(
        `/api/posts/${mine.id}/comments`,
        {
          text: 'A rude comment',
        },
      );
      expect(commented.status).toBe(201);
      const comments = (await t.guest().get(`/api/posts/${mine.id}`)).body
        .comments as any[];
      const commentId = comments.find((c) => c.text === 'A rude comment')
        .id as string;
      const onComment = await report(author, 'comment', commentId, 'Rude');
      expect(onComment.status).toBe(201);
      expect(onComment.body).toMatchObject({
        contentType: 'comment',
        contentId: commentId,
        reason: 'Rude',
        status: 'open',
        reporter: { id: author.id },
      });
      const trip = await author.client.post('/api/itineraries', {
        title: 'Reported trip',
        countryCodes: ['EG'],
        startDate: day(30),
      });
      await author.client.patch(`/api/itineraries/${trip.body.id}`, {
        visibility: 'public',
      });
      const onTrip = await report(
        reader,
        'itinerary',
        trip.body.id as string,
        'Scam',
      );
      expect(onTrip.status).toBe(201);
      expect(onTrip.body).toMatchObject({
        contentType: 'itinerary',
        contentId: trip.body.id,
        reason: 'Scam',
        status: 'open',
        reporter: { id: reader.id },
      });
      expect(
        (await report(reader, 'itinerary', trip.body.id as string, 'Again'))
          .status,
      ).toBe(409);
    });

    // source: GEN-10 "view the list of open reports"; matrix scenario 1 "resolved ones not listed
    // as open". The list defaults to open reports (route comment in the PDF 8.2 row).
    it('the report list without a status shows only open reports: a resolved report leaves it and is found by its status', async () => {
      const admin = await t.admin();
      const author = await t.user('Open List Author');
      const mine = await newPost(author);
      const created = (await report(reader, 'post', mine.id, 'Check me')).body;
      const ids = async (query: Record<string, string> = {}) =>
        (
          (await admin.get('/api/admin/reports', { query })).body.items as any[]
        ).map((r) => r.id);
      expect(await ids()).toContain(created.id);
      const resolved = await admin.patch(`/api/admin/reports/${created.id}`, {
        action: 'dismiss',
      });
      expect(resolved.status).toBe(200);
      expect(await ids()).not.toContain(created.id);
      expect(await ids({ status: 'open' })).not.toContain(created.id);
      expect(await ids({ status: 'dismissed' })).toContain(created.id);
    });

    // source: GEN-10 "hide or delete any post, comment, review or itinerary directly" and "resolve
    // each by ... hiding the content or deleting it", "Hidden content is visible only to its author
    // and admins"; matrix scenarios 3-8 for a review. Hotel reviews need a Completed stay (HTL-23).
    it('a review is hidden directly, deleted directly and deleted through a report', async () => {
      const admin = await t.admin();
      const hotel = await hotelWithModerator(t, {
        cityId: 'paris',
        countryCode: 'FR',
      });
      const at = (offset: number) => new Date(`${day(offset)}T00:00:00.000Z`);
      const review = async (name: string) => {
        const room = await addRoom(hotel);
        const account = await t.user(name);
        const booking = (await bookRoom(account, hotel.hotelId, room.id, 9, 11))
          .body;
        await payAndConfirm(t, account.client, 'hotel', booking.id as string);
        await t
          .collection('hotelbookings')
          .updateOne(
            { _id: t.oid(booking.id as string) },
            { $set: { checkIn: at(-3), checkOut: at(-1) } },
          );
        await t
          .collection('roomnights')
          .deleteMany({ bookingId: t.oid(booking.id as string) });
        await t.service(HotelBookingLifecycleService).completeStays();
        const res = await account.client.post(
          `/api/hotel-bookings/${booking.id}/review`,
          {
            rating: 4,
            text: `Review of ${name}`,
          },
        );
        expect(res.status).toBe(201);
        return {
          account,
          bookingId: booking.id as string,
          id: res.body.id as string,
        };
      };
      const publicIds = async () =>
        (
          (await t.guest().get(`/api/hotels/${hotel.hotelId}/reviews`)).body
            .items as any[]
        ).map((r) => r.id);
      const ownReview = async (r: { account: Account; bookingId: string }) =>
        (await r.account.client.get(`/api/hotel-bookings/${r.bookingId}`)).body
          .review;

      const hidden = await review('Hidden Hannah');
      const deleted = await review('Deleted Dan');
      const viaReport = await review('Reported Rita');
      expect(await publicIds()).toEqual(
        expect.arrayContaining([hidden.id, deleted.id, viaReport.id]),
      );

      // Direct hide: gone for guests, still there for the author (hidden: true).
      expect(
        (await admin.patch(`/api/admin/content/review/${hidden.id}/hide`, {}))
          .status,
      ).toBe(200);
      expect(await publicIds()).not.toContain(hidden.id);
      expect(await ownReview(hidden)).toMatchObject({
        id: hidden.id,
        hidden: true,
      });

      // Direct delete: gone for everybody and from the author's reservation.
      expect(
        (await admin.delete(`/api/admin/content/review/${deleted.id}`)).status,
      ).toBe(204);
      expect(await publicIds()).not.toContain(deleted.id);
      expect(await ownReview(deleted)).toBeNull();
      expect(
        (await admin.delete(`/api/admin/content/review/${deleted.id}`)).status,
      ).toBe(404);

      // Through a report: resolving it with delete removes the review.
      const flagged = await report(
        reader,
        'review',
        viaReport.id,
        'Fake review',
      );
      expect(flagged.status).toBe(201);
      const resolved = await admin.patch(
        `/api/admin/reports/${flagged.body.id}`,
        { action: 'delete' },
      );
      expect(resolved.status).toBe(200);
      expect(resolved.body.status).toBe('content_deleted');
      expect(await publicIds()).not.toContain(viaReport.id);
      expect(await ownReview(viaReport)).toBeNull();
      const audit = await auditEntries('delete_content');
      expect(
        (audit.items as any[]).some((e) => e.targetId === deleted.id),
      ).toBe(true);
    });
  });

  describe('GEN-07 audit log pagination (Mandatory row 91, GEN-05)', () => {
    // source: matrix GEN-07 scenario 5 "Paginated, page size 10 (GEN-05)". Self-contained: creates
    // twelve entries (six suspensions and six reactivations).
    it('lists 10 entries per page, newest first, and page 2 holds the rest', async () => {
      const admin = await t.admin();
      for (let i = 0; i < 6; i++) {
        const account = await t.user(`Logged ${i}`);
        await admin.patch(`/api/admin/accounts/${account.id}/suspend`, {});
        await admin.patch(`/api/admin/accounts/${account.id}/reactivate`, {});
      }
      const first = await admin.get('/api/admin/audit-logs');
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ page: 1, pageSize: 10 });
      expect(first.body.items).toHaveLength(10);
      expect(first.body.total).toBeGreaterThanOrEqual(12);
      const second = await admin.get('/api/admin/audit-logs', {
        query: { page: 2 },
      });
      expect(second.body.items.length).toBeGreaterThanOrEqual(2);
      const times = (first.body.items as any[]).map((e) =>
        new Date(e.createdAt).getTime(),
      );
      expect(times).toEqual([...times].sort((a, b) => b - a));
      const firstIds = (first.body.items as any[]).map((e) => e.id);
      for (const entry of second.body.items as any[]) {
        expect(firstIds).not.toContain(entry.id);
      }
      expect((await reader.client.get('/api/admin/audit-logs')).status).toBe(
        403,
      );
    });
  });

  describe('GEN-01-B emails for notifications (Bonus row 4)', () => {
    // source: GEN-01-B "send the GEN-01 notifications (plus moderator invitations) by email via
    // SMTP". Every in-app notification of the account must reach its address as an email carrying
    // the same title and message. The wording of titles is not in source (Q0): the kinds are found
    // by the word they contain.
    const mailFor = (to: string, n: { title: string; message: string }) =>
      t.eventually(
        () =>
          Promise.resolve(
            sent.find(
              (m) =>
                m.to === to &&
                m.subject.includes(n.title) &&
                m.text.includes(n.message),
            ),
          ),
        `an email "${n.title}" to ${to}`,
        20_000,
      );
    const expectMirrored = async (account: Account, kinds: RegExp[]) => {
      const all = await t.eventually(
        async () => {
          const list = await notifications(account.client);
          return kinds.every((k) => list.some((n) => k.test(n.title)))
            ? list
            : undefined;
        },
        `notifications ${kinds.join(', ')} for ${account.email}`,
      );
      for (const kind of kinds) {
        const n = all.find((x) => kind.test(x.title))!;
        expect((await mailFor(account.email, n)).to).toBe(account.email);
      }
    };

    it('booking confirmation, schedule change, cancellation and refund reach the user by email', async () => {
      const airline = await airlineWithModerator(t);
      const flight = await bookableFlight(
        airline,
        { inDays: 60 },
        { price: 20000 },
      );
      // A tier that applies 60 days before departure, so the cancellation gives a refund (PAY-03).
      await airline.moderator.client.put(
        `/api/airlines/${airline.airlineId}/cancellation-policy`,
        { tiers: [{ daysBefore: 30, refundPercentage: 100 }] },
      );
      const account = await t.user('Mailed Mia');
      const held = await holdFlight(account, flight.id);
      await payAndConfirm(t, account.client, 'flight', held.body.id as string);
      const moved = await airline.moderator.client.patch(
        `/api/flights/${flight.id}`,
        {
          departureLocal: `${day(61)}T10:00`,
          arrivalLocal: `${day(61)}T11:00`,
        },
      );
      expect(moved.status).toBe(200);
      const cancelled = await account.client.post(
        `/api/flight-bookings/${held.body.id}/cancel`,
      );
      expect(cancelled.status).toBe(200);
      await expectMirrored(account, [
        /confirm/i,
        /schedule|time|change/i,
        /cancel/i,
        /refund/i,
      ]);
    });

    it('a provider deactivation reaches its moderator and a user with a Confirmed booking by email', async () => {
      const admin = await t.admin();
      const airline = await airlineWithModerator(t);
      const flight = await bookableFlight(airline, { inDays: 62 });
      const account = await t.user('Booked Ben');
      const held = await holdFlight(account, flight.id);
      await payAndConfirm(t, account.client, 'flight', held.body.id as string);
      await admin.patch(
        `/api/admin/providers/airline/${airline.airlineId}/deactivate`,
        {
          reason: 'Licence review',
        },
      );
      await expectMirrored(airline.moderator, [/deactivated/i]);
      await expectMirrored(account, [/deactivated/i]);
    });
  });
});
