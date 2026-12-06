import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Types } from 'mongoose';
import { AccountStatus, Role } from '../common/enums';
import { SessionsService } from './sessions.service';

// Area: Auth & Accounts
// source: docs/requirements/Final_ SP1_Reviewed_Requirements UPDATED.xlsx, Mandatory row ACC-06:
// "The system shall allow a logged-in user to log out, which clears the authentication cookies and
// revokes the refresh token on the server. A session with no authenticated request for 30 minutes
// shall expire and require a new login."
// Decision (team leader, 6 Dec 2026): the 30-minute value is pinned by a test that does not wait
// 30 real minutes. Jest modern fake timers move the clock; the real JwtService signs and verifies
// with that clock. Boundary: 29 min 59 s idle keeps the session, exactly 30 min ends it.
// "Expires" at exactly 30 minutes (not 30 min + 1 ms) is not stated in the source: not in source
// (Q0); the code treats the 30th minute as expired and the test pins that choice.

const MINUTE = 60_000;
const SECOND = 1_000;

type SessionDoc = {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  tokenHash: string;
  lastActivityAt: Date;
  expiresAt: Date;
  revokedAt?: Date | null;
};

describe('SessionsService 30-minute inactivity (ACC-06)', () => {
  const userId = new Types.ObjectId();
  let docs: SessionDoc[];
  let service: SessionsService;

  beforeEach(() => {
    // Only the clock (Date) is faked; timers and microtasks stay real so the async JWT calls run.
    jest.useFakeTimers({
      now: new Date('2026-12-01T10:00:00.000Z'),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    docs = [];
    // In-memory stand-in for the sessions collection (external boundary: the database).
    const sessionModel = {
      create: (doc: SessionDoc) => {
        docs.push({ revokedAt: null, ...doc });
        return Promise.resolve(doc);
      },
      findById: (id: string) => ({
        exec: () =>
          Promise.resolve(docs.find((d) => d._id.toString() === id) ?? null),
      }),
      updateOne: (
        filter: { _id: Types.ObjectId; tokenHash?: string },
        update: { $set: Partial<SessionDoc> },
      ) => ({
        exec: () => {
          const doc = docs.find((d) => d._id.equals(filter._id));
          const matches =
            !!doc &&
            !doc.revokedAt &&
            (filter.tokenHash === undefined ||
              doc.tokenHash === filter.tokenHash);
          if (matches) Object.assign(doc, update.$set);
          return Promise.resolve({ modifiedCount: matches ? 1 : 0 });
        },
      }),
    };
    const config = {
      getOrThrow: (key: string) => `${key}-test-secret`,
    };
    const usersService = {
      findById: () =>
        Promise.resolve({
          _id: userId,
          role: Role.User,
          status: AccountStatus.Active,
          mustChangePassword: false,
          emailVerified: true,
        }),
    };
    service = new SessionsService(
      sessionModel as never,
      new JwtService({}),
      config as never,
      usersService as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('the session is created with an idle limit of exactly 30 minutes', async () => {
    await service.start(userId.toString());
    expect(docs[0].expiresAt.getTime() - docs[0].lastActivityAt.getTime()).toBe(
      30 * MINUTE,
    );
  });

  it('a refresh after 29 minutes 59 seconds without a request still works', async () => {
    const { refreshToken } = await service.start(userId.toString());
    jest.setSystemTime(Date.now() + 30 * MINUTE - SECOND);
    const renewed = await service.refresh(refreshToken);
    expect(renewed.refreshToken).not.toBe(refreshToken);
  });

  it('a refresh after exactly 30 minutes without a request is refused with 401', async () => {
    const { refreshToken } = await service.start(userId.toString());
    jest.setSystemTime(Date.now() + 30 * MINUTE);
    await expect(service.refresh(refreshToken)).rejects.toThrow(
      new UnauthorizedException('Your session has ended. Please log in again'),
    );
  });

  it('a refresh after 31 minutes without a request is refused with 401', async () => {
    const { refreshToken } = await service.start(userId.toString());
    jest.setSystemTime(Date.now() + 31 * MINUTE);
    await expect(service.refresh(refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('an authenticated request at minute 10 restarts the 30 minutes: valid at 10+29:59, ended at 10+30:00', async () => {
    const first = await service.start(userId.toString());
    jest.setSystemTime(Date.now() + 10 * MINUTE); // access token (15 min) still valid
    await service.authenticate(first.accessToken);

    // Ends 30 minutes after that request, not 30 minutes after login.
    const t10 = Date.now();
    jest.setSystemTime(t10 + 30 * MINUTE - SECOND);
    const second = await service.refresh(first.refreshToken);
    expect(second.refreshToken).not.toBe(first.refreshToken);

    // Second session: same request, then exactly 30 minutes of silence.
    docs.length = 0;
    jest.setSystemTime(t10);
    const third = await service.start(userId.toString());
    jest.setSystemTime(t10 + 10 * MINUTE);
    await service.authenticate(third.accessToken);
    jest.setSystemTime(t10 + 10 * MINUTE + 30 * MINUTE);
    await expect(service.refresh(third.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('an idle session cannot make an authenticated request after 30 minutes (401)', async () => {
    // Access token lives 15 minutes, so a request at minute 14 moves the deadline to minute 44;
    // at minute 14 + 30 the idle limit (not the token) ends the session.
    const { accessToken, refreshToken } = await service.start(
      userId.toString(),
    );
    jest.setSystemTime(Date.now() + 14 * MINUTE);
    await service.authenticate(accessToken);
    jest.setSystemTime(Date.now() + 30 * MINUTE);
    await expect(service.refresh(refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
