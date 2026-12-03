import {
  ConflictException,
  HttpException,
  UnauthorizedException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import {
  ALREADY_VERIFIED,
  EmailVerificationService,
  RESEND_COOLDOWN_MS,
  RESEND_TOO_SOON,
} from './email-verification.service';
import { EmailTokenPurpose } from './schemas/email-token.schema';

// ACC-02 (Bonus sheet row 2): "The system shall send a verification link by email after
// registration and block booking until the email is verified." Resending a new link to the
// logged-in unverified user: Khaled's decision 2026-12-03 ("Yes, add resend").
// Status codes, the 60 s cooldown and the texts: not in source (Q0).
// Only the database model, the users lookup, the mail sender and the clock are faked.

const NOW = new Date('2026-12-03T10:00:00.000Z');
const userId = new Types.ObjectId('665f1c2a9b1e8a0012345671');

function setup(opts: {
  user: { emailVerified: boolean } | null;
  lastCreatedAt?: Date;
}) {
  const lastToken =
    opts.lastCreatedAt === undefined ? null : { createdAt: opts.lastCreatedAt };
  const lean = jest.fn().mockReturnValue({
    exec: () => Promise.resolve(lastToken),
  });
  const sort = jest.fn().mockReturnValue({ lean });
  const findOne = jest.fn().mockReturnValue({ sort });
  const updateMany = jest
    .fn()
    .mockReturnValue({ exec: () => Promise.resolve({}) });
  const create = jest.fn().mockResolvedValue({});
  const sendMail = jest.fn().mockResolvedValue(undefined);
  const user =
    opts.user === null
      ? null
      : {
          _id: userId,
          email: 'traveler@example.com',
          emailVerified: opts.user.emailVerified,
        };
  const service = new EmailVerificationService(
    { findOne, updateMany, create } as never,
    { findById: jest.fn().mockResolvedValue(user) } as never,
    {
      get: (key: string) =>
        key === 'FRONTEND_URL' ? 'http://front.test' : 'test',
    } as never,
    { sendMail } as never,
  );
  return { service, findOne, sort, updateMany, create, sendMail };
}

describe('EmailVerificationService.resend (ACC-02 resend link)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  // source: ACC-02 + Khaled decision 2026-12-03; replacing the old link: not in source (Q0)
  it('invalidates every unused verification link of the user, then creates and mails a new 24 h link', async () => {
    const { service, updateMany, create, sendMail } = setup({
      user: { emailVerified: false },
    });

    await service.resend(userId.toString());

    expect(updateMany).toHaveBeenCalledWith(
      {
        userId,
        purpose: EmailTokenPurpose.VerifyEmail,
        usedAt: null,
      },
      { $set: { usedAt: NOW } },
    );
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      userId,
      tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
      purpose: EmailTokenPurpose.VerifyEmail,
      // the existing 24 h link lifetime (email-verification.service.ts VERIFY_EMAIL_TTL_MS)
      expiresAt: new Date('2026-12-04T10:00:00.000Z'),
    });
    expect(updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      create.mock.invocationCallOrder[0],
    );
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'traveler@example.com',
        subject: 'Verify your email address',
        text: expect.stringContaining(
          'http://front.test/verify-email?token=',
        ) as unknown,
      }),
    );
  });

  // source: not in source (Q0): an already verified account gets 409 and no new link
  it('refuses an already verified account with 409 and sends nothing', async () => {
    const { service, updateMany, create, sendMail } = setup({
      user: { emailVerified: true },
    });

    const err = await service
      .resend(userId.toString())
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ConflictException);
    expect((err as HttpException).getStatus()).toBe(409);
    expect((err as HttpException).message).toBe(ALREADY_VERIFIED);
    expect(updateMany).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  // source: not in source (Q0): cooldown of 60 s after the last link, answered with 429
  it('refuses with 429 when the last link was created 59 s ago and sends nothing', async () => {
    const { service, findOne, sort, updateMany, create, sendMail } = setup({
      user: { emailVerified: false },
      lastCreatedAt: new Date(NOW.getTime() - 59_000),
    });

    const err = await service
      .resend(userId.toString())
      .catch((e: unknown) => e);

    expect(RESEND_COOLDOWN_MS).toBe(60_000);
    expect(findOne).toHaveBeenCalledWith({
      userId,
      purpose: EmailTokenPurpose.VerifyEmail,
    });
    expect(sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(429);
    expect((err as HttpException).message).toBe(RESEND_TOO_SOON);
    expect(updateMany).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  // source: not in source (Q0): boundary, exactly 60 s after the last link a new one is allowed
  it('allows a new link exactly 60 s after the last one', async () => {
    const { service, create, sendMail } = setup({
      user: { emailVerified: false },
      lastCreatedAt: new Date(NOW.getTime() - 60_000),
    });

    await service.resend(userId.toString());

    expect(create).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  // source: not in source (Q0): the session's account no longer exists -> 401
  it('answers 401 when the account of the session does not exist', async () => {
    const { service, create } = setup({ user: null });

    const err = await service
      .resend(userId.toString())
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as HttpException).message).toBe('You must be logged in');
    expect(create).not.toHaveBeenCalled();
  });
});
