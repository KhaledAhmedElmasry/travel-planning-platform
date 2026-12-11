// System tests: accounts and sessions, over HTTP against the real application.
// Expected results come from the Excel sheet "Mandatory" (row in brackets) and the project
// description section 8.1.
import { Client, PASSWORD, TestApp, unique } from '../support/harness';
import {
  adult,
  airlineWithModerator,
  bookableFlight,
  payAndConfirm,
} from '../support/scenarios';

describe('Accounts and sessions', () => {
  const t = new TestApp();
  beforeAll(() => t.start());
  afterAll(() => t.stop());

  const registration = (overrides: Record<string, unknown> = {}) => ({
    name: 'Nour Hassan',
    email: `${unique('reg')}@example.com`,
    password: PASSWORD,
    acceptTerms: true,
    ...overrides,
  });
  const login = (email: string, password: string) =>
    t.guest().post('/api/auth/login', { email, password });

  it('the server reports that it runs and is connected to MongoDB Atlas', async () => {
    const res = await t.guest().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'connected' });
  });

  describe('ACC-01 registration (Mandatory row 2)', () => {
    it('registers a guest with name, unique email, password and consent as a registered user', async () => {
      const body = registration();
      const res = await t.guest().post('/api/auth/register', body);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        name: 'Nour Hassan',
        email: body.email,
        role: 'user',
        status: 'active',
      });
      expect(res.body.id).toMatch(/^[0-9a-f]{24}$/);
      expect(JSON.stringify(res.body)).not.toContain(PASSWORD);
    });

    it.each([
      ['an invalid email', { email: 'not-an-email' }, 'email'],
      ['a password shorter than 8 characters', { password: 'Ab1' }, 'password'],
      ['a password without a digit', { password: 'OnlyLetters' }, 'password'],
      ['a password without a letter', { password: '1234567890' }, 'password'],
      ['consent not given', { acceptTerms: false }, 'acceptTerms'],
      ['a missing name', { name: '' }, 'name'],
    ])(
      'rejects %s with a field-level error (GEN-02)',
      async (_case, overrides, field) => {
        const res = await t
          .guest()
          .post('/api/auth/register', registration(overrides));
        expect(res.status).toBe(400);
        expect(
          res.body.fieldErrors.map((e: { field: string }) => e.field),
        ).toContain(field);
      },
    );

    it('accepts a password of exactly 8 characters with one letter and one digit', async () => {
      const res = await t
        .guest()
        .post('/api/auth/register', registration({ password: 'abcdefg1' }));
      expect(res.status).toBe(201);
    });

    // source: Mandatory row 2 (ACC-01) "at least 8" characters; boundary: 7 characters with a letter
    // and a digit is one short (F-t-auth-1).
    it('rejects a password of 7 characters that has a letter and a digit', async () => {
      const res = await t
        .guest()
        .post('/api/auth/register', registration({ password: 'abcdef1' }));
      expect(res.status).toBe(400);
      expect(
        res.body.fieldErrors.map((e: { field: string }) => e.field),
      ).toContain('password');
    });

    it('rejects an email that is already registered, whatever its letter case', async () => {
      const body = registration();
      expect((await t.guest().post('/api/auth/register', body)).status).toBe(
        201,
      );
      const again = await t.guest().post('/api/auth/register', {
        ...body,
        email: body.email.toUpperCase(),
      });
      expect(again.status).toBe(409);
      // ACC-01: "reject the form with an inline error" -> a field-level error on email (GEN-02).
      expect(again.body.fieldErrors).toEqual([
        { field: 'email', messages: [expect.stringMatching(/already/i)] },
      ]);
    });

    it('ACC-18: a role sent at registration never creates an admin', async () => {
      const res = await t
        .guest()
        .post('/api/auth/register', registration({ role: 'admin' }));
      expect(res.status).toBe(201);
      expect(res.body.role).toBe('user');
    });

    it('GEN-13: the password is stored only as a salted hash', async () => {
      const body = registration();
      await t.guest().post('/api/auth/register', body);
      const stored = await t.collection('users').findOne({ email: body.email });
      expect(stored?.password).toBeUndefined();
      expect(stored?.passwordHash).toMatch(/^\$2[aby]\$\d{2}\$/);
      expect(stored?.passwordHash).not.toContain(PASSWORD);
    });
  });

  describe('ACC-04 login, ACC-19 cookies (Mandatory rows 3 and 101)', () => {
    it('logs in and issues the access and refresh tokens as httpOnly, Secure, SameSite cookies', async () => {
      const user = await t.user();
      const client = t.guest();
      const res = await client.post('/api/auth/login', {
        email: user.email,
        password: PASSWORD,
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: user.id,
        email: user.email,
        role: 'user',
      });
      for (const name of ['access_token', 'refresh_token']) {
        expect(client.cookies.has(name)).toBe(true);
        const attributes = client.cookieAttributes.get(name)!.toLowerCase();
        expect(attributes).toContain('httponly');
        expect(attributes).toContain('secure');
        expect(attributes).toMatch(/samesite=(strict|lax)/);
      }
      // Milestone 2 same-origin frontend: the access cookie comes with page requests too (path /)
      // so server-rendered pages see the session; the refresh token stays on /api/auth only.
      expect(
        client.cookieAttributes.get('access_token')!.toLowerCase(),
      ).toMatch(/(^|;\s*)path=\/(;|$)/);
      expect(
        client.cookieAttributes.get('refresh_token')!.toLowerCase(),
      ).toMatch(/(^|;\s*)path=\/api\/auth(;|$)/);
      expect(JSON.stringify(res.body)).not.toContain(
        client.cookies.get('access_token'),
      );
    });

    it('the current user comes from /auth/me, and a guest gets 401', async () => {
      const user = await t.user('Me Tester');
      const me = await user.client.get('/api/auth/me');
      expect(me.status).toBe(200);
      expect(me.body).toMatchObject({
        id: user.id,
        name: 'Me Tester',
        role: 'user',
        status: 'active',
      });
      expect((await t.guest().get('/api/auth/me')).status).toBe(401);
    });

    it('answers a wrong password and an unknown email with the same generic message', async () => {
      const user = await t.user();
      const wrong = await login(user.email, 'Wrong1234');
      const unknown = await login(`${unique('no')}@example.com`, 'Wrong1234');
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(wrong.body.message).toMatch(/^invalid email or password$/i);
      expect(unknown.body.message).toBe(wrong.body.message);
    });

    // source: Excel Mandatory row 3 ACC-04 "On failure it shall show a generic 'invalid email or
    // password' message" + Q31 answer: every failed login, incl. a malformed email, gets
    // "Invalid email or password". Status 401 = same as a wrong password (test above).
    it.each([
      ['a malformed email', 'not-an-email'],
      ['an empty email', ''],
    ])(
      'answers a login with %s with the same generic message (Q31)',
      async (_case, email) => {
        const res = await login(email, 'Wrong1234');
        expect(res.status).toBe(401);
        expect(res.body.message).toBe('Invalid email or password');
        expect(res.body.fieldErrors).toBeUndefined();
      },
    );

    // not in source (Q0): the email must still be a string, so a JSON object never reaches the
    // account lookup (no query-operator injection such as {"$ne": null}). Status and text are Q0.
    it('rejects a login whose email is not a string with a 400 field error, never a session', async () => {
      const res = await t.guest().post('/api/auth/login', {
        email: { $ne: null },
        password: 'Wrong1234',
      });
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors).toEqual([
        { field: 'email', messages: ['Email is required'] },
      ]);
    });

    it('the seeded admin logs in with role admin (ACC-18)', async () => {
      const admin = await t.admin();
      expect((await admin.get('/api/auth/me')).body.role).toBe('admin');
    });
  });

  describe('ACC-05 lockout (Mandatory row 4)', () => {
    it('locks the account for 15 minutes after 5 consecutive failed logins', async () => {
      const user = await t.user();
      for (let i = 1; i <= 4; i++) {
        expect((await login(user.email, 'Wrong1234')).status).toBe(401);
      }
      const before = Date.now();
      const fifth = await login(user.email, 'Wrong1234');
      expect(fifth.status).toBe(403);
      expect(fifth.body.message).toMatch(/locked/i);
      const stored = await t.collection('users').findOne({ email: user.email });
      const lockedFor = new Date(stored!.lockUntil as Date).getTime() - before;
      expect(lockedFor).toBeGreaterThan(14.9 * 60_000);
      expect(lockedFor).toBeLessThan(15.1 * 60_000);
      // Even the right password is refused while the lock lasts.
      const right = await login(user.email, PASSWORD);
      expect(right.status).toBe(403);
      expect(right.body.message).toMatch(/locked/i);
      // After the 15 minutes the account can log in again.
      await t
        .collection('users')
        .updateOne(
          { email: user.email },
          { $set: { lockUntil: new Date(Date.now() - 1000) } },
        );
      expect((await login(user.email, PASSWORD)).status).toBe(200);
    });

    it('a successful login resets the counter', async () => {
      const user = await t.user();
      for (let i = 1; i <= 4; i++) await login(user.email, 'Wrong1234');
      expect((await login(user.email, PASSWORD)).status).toBe(200);
      for (let i = 1; i <= 4; i++) {
        expect((await login(user.email, 'Wrong1234')).status).toBe(401);
      }
      expect((await login(user.email, PASSWORD)).status).toBe(200);
    });
  });

  describe('ACC-06 logout and session expiry (Mandatory row 5)', () => {
    it('logout clears both cookies and revokes the refresh token on the server', async () => {
      const user = await t.user();
      const oldCookies = new Map(user.client.cookies);
      const res = await user.client.post('/api/auth/logout');
      expect(res.status).toBe(204);
      expect(user.client.cookies.has('access_token')).toBe(false);
      expect(user.client.cookies.has('refresh_token')).toBe(false);
      // A copy of the old cookies no longer works: the session is revoked on the server.
      const copy: Client = t.guest();
      oldCookies.forEach((value, name) => copy.cookies.set(name, value));
      expect((await copy.get('/api/auth/me')).status).toBe(401);
      expect((await copy.post('/api/auth/refresh')).status).toBe(401);
    });

    const setIdle = (userId: string, minutes: number) =>
      t.collection('sessions').updateMany(
        { userId: t.oid(userId) },
        {
          $set: {
            lastActivityAt: new Date(Date.now() - minutes * 60_000),
            expiresAt: new Date(Date.now() + (30 - minutes) * 60_000),
          },
        },
      );

    it('a session without an authenticated request for 30 minutes expires', async () => {
      const user = await t.user();
      await setIdle(user.id, 29);
      expect((await user.client.get('/api/auth/me')).status).toBe(200);
      await setIdle(user.id, 31);
      expect((await user.client.get('/api/auth/me')).status).toBe(401);
      expect((await user.client.post('/api/auth/refresh')).status).toBe(401);
    });

    it('every authenticated request restarts the 30 minutes', async () => {
      const user = await t.user();
      // 29 minutes 30 seconds idle, then one request ...
      await setIdle(user.id, 29.5);
      expect((await user.client.get('/api/auth/me')).status).toBe(200);
      // ... so the session now ends 30 minutes after that request.
      const session = await t
        .collection('sessions')
        .findOne({ userId: t.oid(user.id) });
      const left = new Date(session!.expiresAt as Date).getTime() - Date.now();
      expect(left).toBeGreaterThan(29.5 * 60_000);
      expect(left).toBeLessThanOrEqual(30 * 60_000);
    });

    it('a request 20 seconds after the previous one also restarts the 30 minutes', async () => {
      const user = await t.user();
      await t.collection('sessions').updateMany(
        { userId: t.oid(user.id) },
        {
          $set: {
            lastActivityAt: new Date(Date.now() - 20_000),
            expiresAt: new Date(Date.now() + 30 * 60_000 - 20_000),
          },
        },
      );
      expect((await user.client.get('/api/auth/me')).status).toBe(200);
      const session = await t
        .collection('sessions')
        .findOne({ userId: t.oid(user.id) });
      const left = new Date(session!.expiresAt as Date).getTime() - Date.now();
      expect(left).toBeGreaterThan(30 * 60_000 - 5_000);
    });
  });

  describe('ACC-08 change password (Mandatory row 7)', () => {
    it('changes the password with the current password and a new one that meets the rules', async () => {
      const user = await t.user();
      const res = await user.client.patch('/api/auth/change-password', {
        currentPassword: PASSWORD,
        newPassword: 'NewPassw0rd',
      });
      expect(res.status).toBe(200);
      expect((await login(user.email, PASSWORD)).status).toBe(401);
      expect((await login(user.email, 'NewPassw0rd')).status).toBe(200);
    });

    it('rejects a wrong current password and a new password that breaks the rules', async () => {
      const user = await t.user();
      const wrong = await user.client.patch('/api/auth/change-password', {
        currentPassword: 'Wrong1234',
        newPassword: 'NewPassw0rd',
      });
      expect(wrong.status).toBe(400);
      expect(wrong.body.fieldErrors[0].field).toBe('currentPassword');
      const weak = await user.client.patch('/api/auth/change-password', {
        currentPassword: PASSWORD,
        newPassword: 'short1',
      });
      expect(weak.status).toBe(400);
      expect(weak.body.fieldErrors[0].field).toBe('newPassword');
      expect((await login(user.email, PASSWORD)).status).toBe(200);
      const guest = await t.guest().patch('/api/auth/change-password', {
        currentPassword: PASSWORD,
        newPassword: 'NewPassw0rd',
      });
      expect(guest.status).toBe(401);
    });
  });

  describe('ACC-09 profile (Mandatory row 8) and GET /users/me', () => {
    it('edits name, phone number and preferred currency', async () => {
      const user = await t.user();
      const res = await user.client.patch('/api/users/me', {
        name: 'New Name',
        phone: '+20 100 123 4567',
        preferredCurrency: 'EUR',
      });
      expect(res.status).toBe(200);
      const me = await user.client.get('/api/users/me');
      expect(me.body).toMatchObject({
        id: user.id,
        name: 'New Name',
        phone: '+20 100 123 4567',
        preferredCurrency: 'EUR',
        email: user.email,
      });
    });

    it('saves nothing when one field fails validation', async () => {
      const user = await t.user('Keep Me');
      const res = await user.client.patch('/api/users/me', {
        name: 'Changed',
        preferredCurrency: 'XXX',
      });
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors[0].field).toBe('preferredCurrency');
      const bad = await user.client.patch('/api/users/me', {
        name: 'Changed',
        phone: 'abc',
      });
      expect(bad.status).toBe(400);
      expect((await user.client.get('/api/users/me')).body.name).toBe(
        'Keep Me',
      );
    });

    // source: Mandatory row 8 (ACC-09) "edit name, phone number and preferred currency"; matrix
    // scenario 4: email and role cannot be changed through this action (F-t-auth-11). The status
    // code for the extra fields is not in source (Q0), so only the outcome is asserted.
    it('cannot change the email or the role', async () => {
      const user = await t.user('Fixed Identity');
      const other = `${unique('new')}@example.com`;
      for (const body of [
        { email: other },
        { role: 'admin' },
        { name: 'Fixed Identity', email: other, role: 'admin' },
      ]) {
        await user.client.patch('/api/users/me', body);
        const me = await user.client.get('/api/users/me');
        expect(me.body.email).toBe(user.email);
        expect((await user.client.get('/api/auth/me')).body.role).toBe('user');
      }
      expect((await login(other, PASSWORD)).status).toBe(401);
      expect((await login(user.email, PASSWORD)).status).toBe(200);
    });

    // not in source (Q0): the name rules are unspecified ("name rules" UNSPECIFIED in the matrix);
    // the message is the one the Swagger contract documents (F-t-auth-12, backend part).
    it.each([[''], ['   ']])(
      'rejects the name %j with "Name cannot be empty" and saves nothing',
      async (name) => {
        const user = await t.user('Keep This');
        const res = await user.client.patch('/api/users/me', { name });
        expect(res.status).toBe(400);
        expect(res.body.fieldErrors).toEqual([
          { field: 'name', messages: ['Name cannot be empty'] },
        ]);
        expect((await user.client.get('/api/users/me')).body.name).toBe(
          'Keep This',
        );
      },
    );

    // source: team leader in chat (23 Nov) - an empty phone number removes the phone (ACC-09);
    // the profile then reports phone null, like an account that never had one.
    it('an empty phone number removes the phone', async () => {
      const user = await t.user();
      await user.client.patch('/api/users/me', { phone: '+20 100 123 4567' });
      const res = await user.client.patch('/api/users/me', { phone: '' });
      expect(res.status).toBe(200);
      expect(res.body.phone).toBeNull();
      expect((await user.client.get('/api/users/me')).body.phone).toBeNull();
    });

    it('accepts only currencies of the supported list (Countries.csv)', async () => {
      const user = await t.user();
      for (const currency of [
        'EGP',
        'AED',
        'GBP',
        'USD',
        'EUR',
        'JPY',
        'SAR',
      ]) {
        const res = await user.client.patch('/api/users/me', {
          preferredCurrency: currency,
        });
        expect(res.status).toBe(200);
      }
      const chf = await user.client.patch('/api/users/me', {
        preferredCurrency: 'CHF',
      });
      expect(chf.status).toBe(400);
      expect((await t.guest().get('/api/users/me')).status).toBe(401);
    });
  });

  describe('ACC-07a admin password reset (Mandatory row 6)', () => {
    const TEMP = 'Temp0rary!x';
    it('sets a temporary password; the account must set a new one at its next login', async () => {
      const admin = await t.admin();
      const user = await t.user();
      const reset = await admin.post(
        `/api/admin/users/${user.id}/reset-password`,
        { temporaryPassword: TEMP },
      );
      expect(reset.status).toBe(200);
      // The old password and the old session stop working.
      expect((await user.client.get('/api/auth/me')).status).toBe(401);
      expect((await login(user.email, PASSWORD)).status).toBe(401);
      const client = t.guest();
      const first = await client.post('/api/auth/login', {
        email: user.email,
        password: TEMP,
      });
      expect(first.status).toBe(200);
      expect(first.body.mustChangePassword).toBe(true);
      // Nothing else is allowed until the password is changed.
      expect((await client.get('/api/users/me')).status).toBe(403);
      const weak = await client.patch('/api/auth/change-password', {
        currentPassword: TEMP,
        newPassword: 'weak',
      });
      expect(weak.status).toBe(400);
      const changed = await client.patch('/api/auth/change-password', {
        currentPassword: TEMP,
        newPassword: 'Fresh1234',
      });
      expect(changed.status).toBe(200);
      expect((await client.get('/api/users/me')).status).toBe(200);
      expect((await client.get('/api/auth/me')).body.mustChangePassword).toBe(
        false,
      );
    });

    it('is for admins only and rejects a temporary password that breaks the rules', async () => {
      const admin = await t.admin();
      const user = await t.user();
      const other = await t.user();
      const path = `/api/admin/users/${user.id}/reset-password`;
      const body = { temporaryPassword: TEMP };
      expect((await other.client.post(path, body)).status).toBe(403);
      expect((await t.guest().post(path, body)).status).toBe(401);
      expect(
        (await admin.post(path, { temporaryPassword: 'weak' })).status,
      ).toBe(400);
      const missing = await admin.post(
        '/api/admin/users/000000000000000000000000/reset-password',
        body,
      );
      expect(missing.status).toBe(404);
      expect((await login(user.email, PASSWORD)).status).toBe(200);
    });
  });

  describe('ACC-12 deactivate own account (Mandatory row 11)', () => {
    it('a deactivated user cannot log in and the session ends', async () => {
      const user = await t.user();
      const res = await user.client.delete('/api/users/me');
      expect(res.status).toBe(204);
      expect((await user.client.get('/api/auth/me')).status).toBe(401);
      const again = await login(user.email, PASSWORD);
      expect([401, 403]).toContain(again.status);
      expect((await t.guest().delete('/api/users/me')).status).toBe(401);
    });

    // source: Mandatory row 11 (ACC-12) "allow a registered user to deactivate their own account";
    // matrix actors: Registered User only (F-t-auth-4). The 403 status is not in source (Q0).
    it('an admin, an airline moderator and a hotel moderator cannot deactivate their account', async () => {
      const admin = await t.admin();
      const airline = await airlineWithModerator(t);
      const hotel = await t.hotel();
      const hotelModerator = await t.moderator('hotel_moderator', hotel.id);
      const accounts = [
        { client: admin, role: 'admin' },
        { client: airline.moderator.client, role: 'airline_moderator' },
        { client: hotelModerator.client, role: 'hotel_moderator' },
      ];
      for (const { client, role } of accounts) {
        expect((await client.delete('/api/users/me')).status).toBe(403);
        const me = await client.get('/api/auth/me');
        expect(me.status).toBe(200);
        expect(me.body.role).toBe(role);
        expect(me.body.status).toBe('active');
      }
    });

    // source: Mandatory row 11 (ACC-12) "Deactivation is blocked while the user has upcoming
    // Confirmed bookings"; matrix scenario 4: only past or Cancelled bookings -> allowed (F-t-auth-5).
    describe('past and Cancelled bookings do not block', () => {
      const confirmedFlightBooking = async () => {
        const airline = await airlineWithModerator(t);
        const flight = await bookableFlight(airline, { inDays: 30 });
        const user = await t.user();
        const held = await user.client.post('/api/flight-bookings/hold', {
          segments: [{ flightId: flight.id, cabinClass: 'economy' }],
          passengers: [adult()],
        });
        expect(held.status).toBe(201);
        await payAndConfirm(t, user.client, 'flight', held.body.id as string);
        return { user, bookingId: held.body.id as string };
      };

      it('a Confirmed booking whose flight has already departed', async () => {
        const { user, bookingId } = await confirmedFlightBooking();
        expect((await user.client.delete('/api/users/me')).status).toBe(409);
        await t
          .collection('flightbookings')
          .updateOne(
            { _id: t.oid(bookingId) },
            { $set: { 'segments.0.departureAt': new Date(Date.now() - 36e5) } },
          );
        expect((await user.client.delete('/api/users/me')).status).toBe(204);
      });

      it('a Cancelled booking', async () => {
        const { user, bookingId } = await confirmedFlightBooking();
        expect((await user.client.delete('/api/users/me')).status).toBe(409);
        const cancelled = await user.client.post(
          `/api/flight-bookings/${bookingId}/cancel`,
        );
        expect(cancelled.status).toBe(200);
        expect(cancelled.body.status).toBe('cancelled');
        expect((await user.client.delete('/api/users/me')).status).toBe(204);
      });
    });
  });

  // source: Mandatory row 85 (GEN-01) "notification list"; GEN-05 list page size 10; matrix GEN-01
  // scenario 11 "List paginated, page size 10" (F-t-auth-15, backend part). The 11 rows are
  // inserted directly, newest last, so the order of the pages is known.
  describe('GEN-05 notification list pagination', () => {
    it('lists 10 per page: 11 notifications give a full first page and one on the second', async () => {
      const user = await t.user();
      const start = Date.now() - 60_000;
      await t.collection('notifications').insertMany(
        Array.from({ length: 11 }, (_, i) => ({
          userId: t.oid(user.id),
          title: `Note ${i + 1}`,
          message: `Message ${i + 1}`,
          type: 'general',
          read: false,
          link: null,
          createdAt: new Date(start + i * 1000),
          updatedAt: new Date(start + i * 1000),
        })),
      );
      const first = await user.client.get('/api/notifications');
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        page: 1,
        pageSize: 10,
        total: 11,
        totalPages: 2,
      });
      expect(first.body.items.map((n: { title: string }) => n.title)).toEqual(
        Array.from({ length: 10 }, (_, i) => `Note ${11 - i}`),
      );
      const second = await user.client.get('/api/notifications', {
        query: { page: 2 },
      });
      expect(second.body).toMatchObject({ page: 2, pageSize: 10, total: 11 });
      expect(second.body.items.map((n: { title: string }) => n.title)).toEqual([
        'Note 1',
      ]);
    });
  });
});
