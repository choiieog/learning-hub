import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TRANSACTION_OPTIONS } from '../../common/constants/transaction.constants';
import {
  DEFAULT_PAGE,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from '../../common/dto/pagination-query.dto';
import { DocumentStatus } from '../../common/enums/document-status.enum';
import { Role } from '../../common/enums/role.enum';
import { UPLOAD_URL_PREFIX } from '../../common/constants/upload.constants';
import { NotificationType, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AVATAR_FRAMES, AvatarFrameDefinition } from './avatar-frame.constants';
import { UpdateProfileDto } from './dto/update-profile.dto';

/** Hồ sơ của chính mình — không bao giờ trả passwordHash / refreshTokenHash. */
const SELF_PROFILE_SELECT = {
  id: true,
  email: true,
  fullName: true,
  bio: true,
  avatarUrl: true,
  avatarFrameId: true,
  avatarFrame: { select: { id: true, name: true, assetUrl: true } },
  role: true,
  status: true,
  warningCount: true,
  level: true,
  exp: true,
  downloadCredits: true,
  emailVerifiedAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

/** Thẻ tài khoản trong bảng quản lý của admin. */
const ADMIN_USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  avatarUrl: true,
  avatarFrame: { select: { assetUrl: true } },
  role: true,
  status: true,
  warningCount: true,
  level: true,
  emailVerifiedAt: true,
  createdAt: true,
  _count: { select: { documents: true } },
} satisfies Prisma.UserSelect;

export interface SelfProfile {
  id: string;
  email: string;
  fullName: string;
  bio: string | null;
  avatarUrl: string | null;
  avatarFrameId: string | null;
  /** gradient/ảnh của khung đang dùng — null khi không dùng khung. */
  avatarFrameUrl: string | null;
  role: Role;
  status: string;
  warningCount: number;
  level: number;
  exp: number;
  /** Số lượt tải tài liệu còn lại. */
  downloadCredits: number;
  emailVerifiedAt: Date | null;
  createdAt: Date;
}

export interface PublicProfile {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  avatarFrameUrl: string | null;
  level: number;
  documentCount: number;
  totalViews: number;
}

export interface AdminUserSummary {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  /** Khung avatar đang dùng — null khi sinh viên chưa chọn khung. */
  avatarFrameUrl: string | null;
  role: string;
  status: string;
  warningCount: number;
  level: number;
  emailVerifiedAt: Date | null;
  createdAt: Date;
  documentCount: number;
}

export interface AdminUserWarning {
  id: string;
  reason: string;
  createdAt: Date;
  admin: { id: string; fullName: string };
}

export interface AdminUserDetail extends AdminUserSummary {
  bio: string | null;
  exp: number;
  warnings: AdminUserWarning[];
}

export interface AdminUsersQuery {
  page?: number;
  limit?: number;
  keyword?: string;
  role?: Role;
  status?: string;
  warnedOnly?: boolean;
}

export interface PaginatedUsers {
  items: AdminUserSummary[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

/**
 * Nghiệp vụ tài khoản: hồ sơ của chính mình + quản lý tài khoản cho admin.
 * Admin endpoint nằm ở modules/admin/admin-users.controller.ts.
 */
@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  /** Hồ sơ đầy đủ của chính mình (không gồm passwordHash). */
  async findById(userId: string): Promise<SelfProfile> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: SELF_PROFILE_SELECT,
    });

    if (!user) {
      throw new NotFoundException('Không tìm thấy tài khoản');
    }

    return toSelfProfile(user);
  }

  /** Hồ sơ công khai: tên, avatar, level, số tài liệu đã duyệt + tổng lượt xem. */
  async getPublicProfile(userId: string): Promise<PublicProfile> {
    const [user, stats] = await this.prisma.$transaction([
      this.prisma.user.findFirst({
        where: { id: userId, deletedAt: null },
        select: {
          id: true,
          fullName: true,
          avatarUrl: true,
          level: true,
          avatarFrame: { select: { assetUrl: true } },
        },
      }),
      this.prisma.document.aggregate({
        where: {
          authorId: userId,
          status: DocumentStatus.APPROVED,
        },
        _count: { _all: true },
        _sum: { viewCount: true },
      }),
    ], TRANSACTION_OPTIONS);

    if (!user) {
      throw new NotFoundException('Không tìm thấy người dùng');
    }

    return {
      id: user.id,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      avatarFrameUrl: user.avatarFrame?.assetUrl ?? null,
      level: user.level,
      documentCount: stats._count._all,
      totalViews: stats._sum.viewCount ?? 0,
    };
  }

  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<SelfProfile> {
    const current = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { id: true },
    });

    if (!current) {
      throw new NotFoundException('Không tìm thấy tài khoản');
    }

    const data: Prisma.UserUpdateInput = {};

    if (dto.fullName !== undefined) {
      data.fullName = dto.fullName;
    }

    if (dto.bio !== undefined) {
      data.bio = dto.bio.trim() === '' ? null : dto.bio;
    }

    if (Object.keys(data).length === 0) {
      return this.findById(userId);
    }

    const user = await this.prisma.user.update({
      where: { id: userId },
      data,
      select: SELF_PROFILE_SELECT,
    });

    return toSelfProfile(user);
  }

  async updateAvatar(userId: string, avatarUrl: string): Promise<SelfProfile> {
    // Chỉ nhận file do server mình lưu (tránh gán URL ngoài vào ảnh đại diện).
    if (!avatarUrl.startsWith(`${UPLOAD_URL_PREFIX}/avatars/`)) {
      throw new BadRequestException(
        'Ảnh đại diện phải được tải lên qua POST /api/uploads với folder "avatars".',
      );
    }

    return this.update(userId, { avatarUrl });
  }

  /** Danh sách tài khoản cho admin: tìm theo email/tên, lọc role, status, đã bị cảnh báo. */
  async findAllForAdmin(query: AdminUsersQuery): Promise<PaginatedUsers> {
    const page = Math.max(1, Number(query.page) || DEFAULT_PAGE);
    const limit = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Number(query.limit) || DEFAULT_PAGE_SIZE),
    );

    // Danh sách này chỉ quản lý sinh viên: tài khoản ADMIN không bị cảnh báo/khoá
    // nên không xuất hiện trong console, kể cả khi lọc theo vai trò.
    const where: Prisma.UserWhereInput = { deletedAt: null, role: Role.USER };

    if (query.status) {
      where.status = query.status as Prisma.UserWhereInput['status'];
    }

    if (query.warnedOnly) {
      where.warningCount = { gt: 0 };
    }

    const keyword = query.keyword?.trim();
    if (keyword) {
      where.OR = [
        { email: { contains: keyword, mode: 'insensitive' } },
        { fullName: { contains: keyword, mode: 'insensitive' } },
      ];
    }

    const [total, users] = await this.prisma.$transaction([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: ADMIN_USER_SELECT,
      }),
    ], TRANSACTION_OPTIONS);

    return {
      items: users.map(toAdminUserSummary),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /** Chi tiết tài khoản cho admin: thông tin + 10 cảnh báo gần nhất. */
  async findDetailForAdmin(userId: string): Promise<AdminUserDetail> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: {
        ...ADMIN_USER_SELECT,
        bio: true,
        exp: true,
        warnings: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            reason: true,
            createdAt: true,
            admin: { select: { id: true, fullName: true } },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('Không tìm thấy tài khoản');
    }

    const { warnings, ...rest } = user;

    return {
      ...toAdminUserSummary(rest),
      bio: rest.bio,
      exp: rest.exp,
      warnings,
    };
  }

  /**
   * Cảnh báo tài khoản: ghi `UserWarning`, tăng `warningCount` và gửi thông báo trong app
   * để sinh viên biết mình vừa bị cảnh báo (kèm lý do + số cảnh báo).
   * Đủ 3 cảnh báo → tự khoá (`BANNED`); `JwtAuthGuard` và login đã chặn tài khoản bị khoá.
   */
  async warn(
    userId: string,
    adminId: string,
    reason: string,
  ): Promise<AdminUserDetail> {
    if (userId === adminId) {
      throw new BadRequestException('Không thể tự gửi cảnh báo cho chính mình');
    }

    const target = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { id: true, role: true, status: true, warningCount: true },
    });

    if (!target) {
      throw new NotFoundException('Không tìm thấy tài khoản');
    }

    if (target.role === Role.ADMIN) {
      throw new BadRequestException(
        'Không thể gửi cảnh báo cho tài khoản quản trị',
      );
    }

    if (target.status === 'BANNED') {
      throw new ConflictException(
        'Tài khoản đã bị khoá, không gửi cảnh báo thêm được',
      );
    }

    const nextCount = target.warningCount + 1;
    const banned = nextCount >= 3;
    const trimmedReason = reason.trim();

    await this.prisma.$transaction([
      this.prisma.userWarning.create({
        data: { reason: trimmedReason, userId, adminId },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: { warningCount: nextCount, status: banned ? 'BANNED' : 'WARNED' },
      }),
      // Cùng transaction với cảnh báo: không có chuyện bị cảnh báo mà không nhận thông báo.
      this.prisma.notification.create({
        data: {
          type: NotificationType.ACCOUNT_WARNING,
          title: banned
            ? 'Tài khoản của bạn đã bị khoá'
            : `Bạn nhận cảnh báo thứ ${nextCount}/3`,
          message: banned
            ? `Lý do: ${trimmedReason} — đây là cảnh báo thứ 3 nên tài khoản đã bị khoá. Liên hệ quản trị viên nếu cần giải thích.`
            : `Lý do: ${trimmedReason} — bạn đang có ${nextCount}/3 cảnh báo; đủ 3 cảnh báo tài khoản sẽ bị khoá.`,
          userId,
        },
      }),
    ], TRANSACTION_OPTIONS);

    return this.findDetailForAdmin(userId);
  }

  /** Danh sách khung avatar + trạng thái mở khoá theo level người gọi. */
  async listAvatarFrames(userId: string): Promise<{
    items: (AvatarFrameDefinition & { unlocked: boolean })[];
    currentFrameId: string | null;
  }> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { level: true, role: true, avatarFrameId: true },
    });

    if (!user) {
      throw new NotFoundException('Không tìm thấy tài khoản');
    }

    await this.ensureAvatarFrames();

    return {
      // Admin mở sẵn mọi khung để kiểm tra/trang trí tài khoản quản trị.
      items: AVATAR_FRAMES.map((frame) => ({
        ...frame,
        unlocked: user.role === 'ADMIN' || user.level >= frame.minLevel,
      })),
      currentFrameId: user.avatarFrameId,
    };
  }

  /** Chọn khung avatar (null = bỏ khung); chặn khung chưa đủ cấp, trừ admin. */
  async setAvatarFrame(
    userId: string,
    frameId: string | null,
  ): Promise<SelfProfile> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { id: true, level: true, role: true },
    });

    if (!user) {
      throw new NotFoundException('Không tìm thấy tài khoản');
    }

    if (frameId === null) {
      return this.update(userId, { avatarFrame: { disconnect: true } });
    }

    const frame = AVATAR_FRAMES.find((item) => item.id === frameId);
    if (!frame) {
      throw new BadRequestException('Khung avatar không tồn tại');
    }

    if (user.role !== 'ADMIN' && user.level < frame.minLevel) {
      throw new ForbiddenException(
        `Khung “${frame.name}” mở ở cấp ${frame.minLevel} — bạn đang ở cấp ${user.level}.`,
      );
    }

    await this.ensureAvatarFrames([frame]);

    return this.update(userId, { avatarFrame: { connect: { id: frame.id } } });
  }

  /** Upsert catalog vào bảng AvatarFrame để `User.avatarFrameId` luôn có khoá ngoại hợp lệ. */
  private async ensureAvatarFrames(
    frames: AvatarFrameDefinition[] = AVATAR_FRAMES,
  ): Promise<void> {
    await this.prisma.$transaction(
      frames.map((frame) =>
        this.prisma.avatarFrame.upsert({
          where: { id: frame.id },
          update: {
            name: frame.name,
            minLevel: frame.minLevel,
            assetUrl: frame.assetUrl,
          },
          create: {
            id: frame.id,
            name: frame.name,
            minLevel: frame.minLevel,
            assetUrl: frame.assetUrl,
          },
        }),
      ),
      TRANSACTION_OPTIONS,
    );
  }

  private async update(
    userId: string,
    data: Prisma.UserUpdateInput,
  ): Promise<SelfProfile> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data,
      select: SELF_PROFILE_SELECT,
    });

    return toSelfProfile(user);
  }
}

function toSelfProfile(
  user: Prisma.UserGetPayload<{ select: typeof SELF_PROFILE_SELECT }>,
): SelfProfile {
  const { avatarFrame, ...rest } = user;

  return {
    ...rest,
    // Prisma trả enum sinh tự động; API dùng enum chung của backend.
    role: rest.role as Role,
    avatarFrameUrl: avatarFrame?.assetUrl ?? null,
  };
}

function toAdminUserSummary(user: {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  avatarFrame: { assetUrl: string } | null;
  role: string;
  status: string;
  warningCount: number;
  level: number;
  emailVerifiedAt: Date | null;
  createdAt: Date;
  _count: { documents: number };
}): AdminUserSummary {
  const { _count, avatarFrame, ...rest } = user;
  return {
    ...rest,
    avatarFrameUrl: avatarFrame?.assetUrl ?? null,
    documentCount: _count.documents,
  };
}
