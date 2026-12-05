import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { AuditAction } from '../common/enums';
import { AuditService } from './audit.service';

// Sources: Mandatory row 91 (GEN-07) "keep an audit log of admin actions (suspensions, deletions)";
// Q9 answer: the admin views the log; Mandatory row 89 (GEN-05) "paginate every list longer than
// 10 rows (page size 10)". Details the sources do not state are labelled "not in source (Q0)".

interface FakeAuditModel {
  new (data: Record<string, unknown>): { save: () => Promise<unknown> };
  find: jest.Mock;
  countDocuments: jest.Mock;
}

function build(opts: {
  saved?: Record<string, unknown>[];
  saveError?: Error;
  logs?: Record<string, unknown>[];
  total?: number;
  adminUser?: { name: string; email: string } | null;
}) {
  const chain: Record<string, jest.Mock> = {};
  for (const m of ['sort', 'skip', 'limit', 'lean']) {
    chain[m] = jest.fn(() => chain);
  }
  chain.exec = jest.fn(() => Promise.resolve(opts.logs ?? []));
  const auditModel = function (this: Record<string, unknown>, data: object) {
    Object.assign(this, data);
    this.save = () => {
      if (opts.saveError) return Promise.reject(opts.saveError);
      opts.saved?.push(this);
      return Promise.resolve(this);
    };
  } as unknown as FakeAuditModel;
  auditModel.find = jest.fn(() => chain);
  auditModel.countDocuments = jest.fn(() => ({
    exec: () => Promise.resolve(opts.total ?? 0),
  }));
  const userChain = {
    select: () => userChain,
    lean: () => userChain,
    exec: () => Promise.resolve(opts.adminUser ?? null),
  };
  const userModel = { findById: jest.fn(() => userChain) };
  const service = new AuditService(auditModel as never, userModel as never);
  return { service, auditModel, chain, userModel };
}

describe('AuditService.record (GEN-07)', () => {
  const adminId = new Types.ObjectId();

  it('stores the action, target and reason of a suspension with the admin name and email', async () => {
    const saved: Record<string, unknown>[] = [];
    const { service } = build({ saved });
    await service.record({
      adminId: adminId.toString(),
      adminName: 'Ada Admin',
      adminEmail: 'ada@example.com',
      action: 'suspend_account',
      targetType: 'account',
      targetId: 'target-1',
      reason: 'abusive content',
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      action: 'suspend_account',
      targetType: 'account',
      targetId: 'target-1',
      reason: 'abusive content',
      adminName: 'Ada Admin',
      adminEmail: 'ada@example.com',
    });
    expect((saved[0].adminId as Types.ObjectId).toString()).toBe(
      adminId.toString(),
    );
  });

  it('reads the admin name and email from the user record when the caller gives none (not in source (Q0))', async () => {
    const saved: Record<string, unknown>[] = [];
    const { service, userModel } = build({
      saved,
      adminUser: { name: 'Ada Admin', email: 'ada@example.com' },
    });
    await service.record({
      adminId: adminId.toString(),
      action: 'delete_content',
    });
    expect(userModel.findById).toHaveBeenCalledWith(adminId.toString());
    expect(saved[0]).toMatchObject({
      adminName: 'Ada Admin',
      adminEmail: 'ada@example.com',
    });
  });

  it('does not look the admin up when name and email are both given (not in source (Q0))', async () => {
    const { service, userModel } = build({});
    await service.record({
      adminId: adminId.toString(),
      adminName: 'A',
      adminEmail: 'a@example.com',
      action: 'x',
    });
    expect(userModel.findById).not.toHaveBeenCalled();
  });

  it('defaults targetType to account, targetId to empty and the reason to the details reason (not in source (Q0))', async () => {
    const saved: Record<string, unknown>[] = [];
    const { service } = build({ saved });
    await service.record({
      adminId: adminId.toString(),
      adminName: 'A',
      adminEmail: 'a@example.com',
      action: 'hide_content',
      details: { reason: 'spam' },
    });
    expect(saved[0]).toMatchObject({
      targetType: 'account',
      targetId: '',
      reason: 'spam',
      details: { reason: 'spam' },
    });
  });

  it('returns null and does not throw when the entry cannot be saved (not in source (Q0))', async () => {
    const { service } = build({ saveError: new Error('db down') });
    jest
      .spyOn(
        (service as unknown as { logger: { error: () => void } }).logger,
        'error',
      )
      .mockImplementation(() => undefined);
    await expect(
      service.record({
        adminId: adminId.toString(),
        adminName: 'A',
        adminEmail: 'a@example.com',
        action: 'x',
      }),
    ).resolves.toBeNull();
  });
});

describe('AuditService.list (GEN-07, GEN-05)', () => {
  const logId = new Types.ObjectId();
  const adminId = new Types.ObjectId();
  const createdAt = new Date('2026-12-01T10:00:00.000Z');

  it('lists the entries newest first with the admin, action, target and reason', async () => {
    const { service, chain } = build({
      total: 1,
      logs: [
        {
          _id: logId,
          adminId,
          adminName: 'Ada Admin',
          adminEmail: 'ada@example.com',
          action: 'suspend_account',
          targetType: 'account',
          targetId: 't1',
          reason: 'abusive content',
          details: { email: 'u@example.com' },
          createdAt,
        },
      ],
    });
    const result = await service.list({});
    expect(chain.sort).toHaveBeenCalledWith({ createdAt: -1 });
    expect(result.items).toEqual([
      {
        id: logId.toString(),
        admin: {
          id: adminId.toString(),
          name: 'Ada Admin',
          email: 'ada@example.com',
        },
        action: 'suspend_account',
        targetType: 'account',
        targetId: 't1',
        reason: 'abusive content',
        details: { email: 'u@example.com' },
        createdAt,
        date: createdAt,
      },
    ]);
  });

  it('pages with page size 10: page 2 skips 10 and takes 10, and totalPages rounds up (GEN-05)', async () => {
    const { service, chain } = build({ total: 25 });
    const result = await service.list({ page: 2 });
    expect(chain.skip).toHaveBeenCalledWith(10);
    expect(chain.limit).toHaveBeenCalledWith(10);
    expect(result).toMatchObject({
      page: 2,
      pageSize: 10,
      total: 25,
      totalPages: 3,
    });
  });

  it('filters by action and by the whole from and to days (UTC)', async () => {
    const { service, auditModel } = build({});
    await service.list({
      action: AuditAction.SuspendAccount,
      from: '2026-12-01',
      to: '2026-12-03',
    });
    expect(auditModel.find).toHaveBeenCalledWith({
      action: 'suspend_account',
      createdAt: {
        $gte: new Date('2026-12-01T00:00:00.000Z'),
        $lte: new Date('2026-12-03T23:59:59.999Z'),
      },
    });
    expect(auditModel.countDocuments).toHaveBeenCalledWith({
      action: 'suspend_account',
      createdAt: {
        $gte: new Date('2026-12-01T00:00:00.000Z'),
        $lte: new Date('2026-12-03T23:59:59.999Z'),
      },
    });
  });

  it('uses an empty filter without query values', async () => {
    const { service, auditModel } = build({});
    await service.list({});
    expect(auditModel.find).toHaveBeenCalledWith({});
  });

  it('rejects from after to with 400 (not in source (Q0))', async () => {
    const { service } = build({});
    await expect(
      service.list({ from: '2026-12-05', to: '2026-12-01' }),
    ).rejects.toThrow(
      new BadRequestException('from date must not be after to date'),
    );
  });

  it('accepts from equal to to (not in source (Q0))', async () => {
    const { service } = build({});
    await expect(
      service.list({ from: '2026-12-01', to: '2026-12-01' }),
    ).resolves.toMatchObject({ total: 0 });
  });
});
