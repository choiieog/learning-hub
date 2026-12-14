import { jest } from '@jest/globals';
import { type ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  downloadRewardForLevel,
  isDownloadUnlimited,
  UNLIMITED_DOWNLOAD_LEVEL,
} from '../../common/constants/download.constants';
import { Role } from '../../common/enums/role.enum';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { DocumentsService } from './documents.service';

const student: AuthenticatedUser = {
  id: 'user-1',
  email: 'student@example.test',
  role: Role.USER,
};

const admin: AuthenticatedUser = {
  id: 'admin-1',
  email: 'admin@example.test',
  role: Role.ADMIN,
};

interface FakeUser {
  level: number;
  downloadCredits: number;
}

function createService(options: {
  document?: { status?: 'PENDING' | 'APPROVED'; authorId?: string } | null;
  user?: FakeUser | null;
  /** Số lượt còn lại sau khi trừ (giả lập DB). */
  remaining?: number;
  decrementFails?: boolean;
}) {
  const document =
    options.document === null
      ? null
      : {
          status: options.document?.status ?? 'APPROVED',
          authorId: options.document?.authorId ?? 'author-1',
        };

  const prisma = {
    document: { findFirst: jest.fn(async () => document) },
    user: {
      findFirst: jest.fn(async () => options.user ?? null),
      updateMany: jest.fn(async () => ({ count: options.decrementFails ? 0 : 1 })),
      findUnique: jest.fn(async () => ({ downloadCredits: options.remaining ?? 0 })),
    },
    downloadLog: { create: jest.fn(async () => ({ id: 'log-1' })) },
    // Chạy callback với chính mock này để kiểm được các lệnh ghi trong transaction.
    $transaction: jest.fn(async (run: (tx: unknown) => Promise<unknown>) => run(prisma)),
  };

  const service = new DocumentsService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  return { service, prisma };
}

describe('download credits', () => {
  it('cộng lượt theo cấp khi bài được duyệt', () => {
    expect(downloadRewardForLevel(1)).toBe(3);
    expect(downloadRewardForLevel(2)).toBe(3);
    expect(downloadRewardForLevel(3)).toBe(4);
    expect(downloadRewardForLevel(4)).toBe(4);
    expect(downloadRewardForLevel(5)).toBe(5);
    expect(downloadRewardForLevel(9)).toBe(5);
    expect(downloadRewardForLevel(UNLIMITED_DOWNLOAD_LEVEL)).toBeNull();
    expect(downloadRewardForLevel(14)).toBeNull();
  });

  it('từ cấp 10 trở lên tải không giới hạn', () => {
    expect(isDownloadUnlimited(9)).toBe(false);
    expect(isDownloadUnlimited(10)).toBe(true);
    expect(isDownloadUnlimited(11)).toBe(true);
  });
});

describe('DocumentsService.registerDownload', () => {
  it('trừ 1 lượt, ghi sổ và trả số lượt còn lại', async () => {
    const { service, prisma } = createService({
      user: { level: 2, downloadCredits: 2 },
      remaining: 1,
    });

    const quota = await service.registerDownload('doc-1', student);

    expect(prisma.user.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.downloadLog.create).toHaveBeenCalledWith({
      data: { userId: student.id, delta: -1, reason: 'DOWNLOAD', refId: 'doc-1' },
    });
    expect(quota).toEqual({ remaining: 1 });
  });

  it('hết lượt thì chặn với code NO_DOWNLOAD_CREDITS và không ghi sổ', async () => {
    const { service, prisma } = createService({
      user: { level: 2, downloadCredits: 0 },
      decrementFails: true,
    });

    await expect(service.registerDownload('doc-1', student)).rejects.toMatchObject({
      status: 403,
      response: { code: 'NO_DOWNLOAD_CREDITS' },
    });
    expect(prisma.downloadLog.create).not.toHaveBeenCalled();
  });

  it('tải bài của chính mình thì không trừ lượt', async () => {
    const { service, prisma } = createService({
      document: { authorId: student.id },
      user: { level: 2, downloadCredits: 4 },
    });

    expect(await service.registerDownload('doc-1', student)).toEqual({ remaining: 4 });
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('cấp 10 trở lên không trừ lượt', async () => {
    const { service, prisma } = createService({
      user: { level: 10, downloadCredits: 0 },
    });

    expect(await service.registerDownload('doc-1', student)).toEqual({ remaining: null });
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('admin không trừ lượt', async () => {
    const { service, prisma } = createService({
      user: { level: 1, downloadCredits: 0 },
    });

    expect(await service.registerDownload('doc-1', admin)).toEqual({ remaining: null });
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('bài chưa duyệt của người khác thì không tìm thấy', async () => {
    const { service } = createService({
      document: { status: 'PENDING' },
      user: { level: 2, downloadCredits: 5 },
    });

    await expect(service.registerDownload('doc-1', student)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
