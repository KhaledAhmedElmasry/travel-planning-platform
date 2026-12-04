import { ForbiddenException, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
import { Role } from '../common/enums';
import { AuthService } from './auth.service';

// Source: Mandatory row 6 (ACC-07a) "reset a user's or moderator's password to a temporary
// password. The account must set a new password ... at its next login." Admin targets (403),
// unknown id (404), session revocation: not in source (Q0).

const targetId = new Types.ObjectId();

function setup(opts: { target: { role: Role } | null; updated?: boolean }) {
  const setTemporaryPassword = jest.fn(() =>
    Promise.resolve(opts.updated ?? true),
  );
  const usersService = {
    findById: jest.fn(() => Promise.resolve(opts.target)),
    setTemporaryPassword,
  };
  const sessionsService = {
    revokeAllForUser: jest.fn(() => Promise.resolve()),
  };
  const service = new AuthService(
    usersService as never,
    sessionsService as never,
    undefined as never,
  );
  return { service, usersService, sessionsService, setTemporaryPassword };
}

describe('AuthService.resetPasswordByAdmin (ACC-07a)', () => {
  it.each([Role.User, Role.AirlineModerator, Role.HotelModerator])(
    'resets the password of a %s: stores a bcrypt hash of the temporary password and marks it to be changed',
    async (role) => {
      const { service, setTemporaryPassword } = setup({ target: { role } });
      const res = await service.resetPasswordByAdmin(targetId, 'Temp0rary!x');
      expect(res).toEqual({
        message:
          'Password reset. The account must set a new password at its next login',
        id: targetId.toString(),
        mustChangePassword: true,
      });
      const [id, hash] = setTemporaryPassword.mock.calls[0] as unknown as [
        Types.ObjectId,
        string,
      ];
      expect(id).toBe(targetId);
      expect(hash).not.toBe('Temp0rary!x');
      expect(await bcrypt.compare('Temp0rary!x', hash)).toBe(true);
    },
  );

  it('ends every session of the account (not in source (Q0))', async () => {
    const { service, sessionsService } = setup({ target: { role: Role.User } });
    await service.resetPasswordByAdmin(targetId, 'Temp0rary!x');
    expect(sessionsService.revokeAllForUser).toHaveBeenCalledWith(targetId);
  });

  it('refuses an admin target with 403 and changes nothing (not in source (Q0))', async () => {
    const { service, setTemporaryPassword, sessionsService } = setup({
      target: { role: Role.Admin },
    });
    await expect(
      service.resetPasswordByAdmin(targetId, 'Temp0rary!x'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(setTemporaryPassword).not.toHaveBeenCalled();
    expect(sessionsService.revokeAllForUser).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown account (not in source (Q0))', async () => {
    const { service, setTemporaryPassword } = setup({ target: null });
    await expect(
      service.resetPasswordByAdmin(targetId, 'Temp0rary!x'),
    ).rejects.toThrow(new NotFoundException('Account not found'));
    expect(setTemporaryPassword).not.toHaveBeenCalled();
  });

  it('answers 404 and ends no session when the account vanished before the update (not in source (Q0))', async () => {
    const { service, sessionsService } = setup({
      target: { role: Role.User },
      updated: false,
    });
    await expect(
      service.resetPasswordByAdmin(targetId, 'Temp0rary!x'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(sessionsService.revokeAllForUser).not.toHaveBeenCalled();
  });
});
