import { Injectable } from '@nestjs/common';
import { TRANSACTION_OPTIONS } from '../../../common/constants/transaction.constants';
import { Role } from '../../../common/enums/role.enum';
import { isDownloadUnlimited } from '../../../common/constants/download.constants';
import { vietnamDayKey } from '../../../common/utils/day-key.util';
import { NotificationType, Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { levelProgress } from '../../gamification/gamification.constants';
import type { AiStudentProfile } from '../ai.types';

/**
 * Dữ liệu cá nhân đưa vào prompt của trợ lý AI (khối `<profile>`).
 *
 * Chỉ đọc dữ liệu của **chính người đang hỏi**: hàm `load()` nhận đúng một `userId` và mọi
 * truy vấn đều lọc theo id đó. Nhờ vậy bot không thể biết thông tin riêng của sinh viên khác;
 * phần công khai duy nhất là bảng xếp hạng (tên + EXP của top đầu), giống trang Bảng xếp hạng.
 *
 * Số liệu được tính lại mỗi câu hỏi (vài truy vấn nhỏ) để câu trả lời luôn khớp trạng thái
 * hiện tại: bài vừa được duyệt, cảnh báo mới hay thông báo chưa đọc đều hiện ngay.
 */

/** Số tài liệu gần nhất của người hỏi đưa vào prompt. */
const RECENT_DOCUMENTS = 5;

/** Số cảnh báo gần nhất (kèm lý do) — đủ để trả lời, không kéo cả lịch sử. */
const RECENT_WARNINGS = 3;

/** Số thông báo gần nhất; nội dung bị cắt ngắn vì chỉ cần đủ ý. */
const RECENT_NOTIFICATIONS = 8;

/** Số hạng đầu của bảng xếp hạng (thông tin công khai). */
const TOP_STUDENTS = 3;

/** Nội dung thông báo dài hơn mức này bị cắt trong `<profile>`. */
const NOTIFICATION_MESSAGE_CHARS = 160;

const NOTIFICATION_TYPE_LABEL: Record<NotificationType, string> = {
  DOCUMENT_APPROVED: 'tài liệu được duyệt',
  DOCUMENT_REJECTED: 'tài liệu bị từ chối',
  DOCUMENT_DELETED: 'tài liệu bị xoá',
  SYSTEM: 'thông báo chung',
  ACCOUNT_WARNING: 'cảnh báo tài khoản',
};

/** `yyyy-mm-dd` (giờ VN) → `dd/mm/yyyy` cho dễ đọc trong câu trả lời. */
function displayDate(date: Date): string {
  const [year, month, day] = vietnamDayKey(date).split('-');

  return `${day}/${month}/${year}`;
}

function shorten(text: string, limit: number): string {
  const single = text.replace(/\s+/g, ' ').trim();

  return single.length > limit ? `${single.slice(0, limit).trimEnd()}…` : single;
}

@Injectable()
export class StudentProfileService {
  constructor(private readonly prisma: PrismaService) {}

  /** `null` khi tài khoản không còn tồn tại (bị xoá giữa phiên). */
  async load(userId: string): Promise<AiStudentProfile | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        fullName: true,
        level: true,
        exp: true,
        downloadCredits: true,
        warningCount: true,
        status: true,
      },
    });

    if (!user) {
      return null;
    }

    const progress = levelProgress(user.exp);

    // Cùng định nghĩa "thấy được" với NotificationsService.findMine: tin của tôi + tin chung
    // mà tôi chưa ẩn. Tin chung chưa đọc = chưa có NotificationRead của tôi.
    const visibleNotifications: Prisma.NotificationWhereInput = {
      OR: [
        { userId },
        { userId: null, reads: { none: { userId, deletedAt: { not: null } } } },
      ],
    };
    const studentBoard: Prisma.UserWhereInput = { role: Role.USER, deletedAt: null };

    const [
      warnings,
      documentGroups,
      documents,
      totalStudents,
      rankedAbove,
      topStudents,
      notifications,
      personalUnread,
      broadcastUnread,
    ] = await this.prisma.$transaction(
      [
        this.prisma.userWarning.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: RECENT_WARNINGS,
          select: { reason: true, createdAt: true },
        }),
        this.prisma.document.groupBy({
          by: ['status'],
          where: { authorId: userId },
          _count: { _all: true },
        }),
        this.prisma.document.findMany({
          where: { authorId: userId },
          orderBy: { createdAt: 'desc' },
          take: RECENT_DOCUMENTS,
          select: { title: true, status: true, viewCount: true, createdAt: true },
        }),
        this.prisma.user.count({ where: studentBoard }),
        this.prisma.user.count({
          where: { ...studentBoard, exp: { gt: user.exp } },
        }),
        this.prisma.user.findMany({
          where: studentBoard,
          orderBy: [{ exp: 'desc' }, { level: 'desc' }, { createdAt: 'asc' }],
          take: TOP_STUDENTS,
          select: { fullName: true, exp: true },
        }),
        this.prisma.notification.findMany({
          where: visibleNotifications,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: RECENT_NOTIFICATIONS,
          select: {
            type: true,
            title: true,
            message: true,
            userId: true,
            readAt: true,
            createdAt: true,
            reads: { where: { userId }, select: { readAt: true } },
          },
        }),
        this.prisma.notification.count({ where: { userId, readAt: null } }),
        this.prisma.notification.count({
          where: { userId: null, reads: { none: { userId } } },
        }),
      ],
      TRANSACTION_OPTIONS,
    );

    let approved = 0;
    let pending = 0;
    for (const group of documentGroups) {
      if (group.status === 'APPROVED') {
        approved = group._count._all;
      } else if (group.status === 'PENDING') {
        pending = group._count._all;
      }
    }

    return {
      fullName: user.fullName,
      level: progress.level,
      exp: progress.exp,
      levelExp: progress.levelExp,
      levelStep: progress.levelStep,
      remaining: progress.remaining,
      downloadCredits: isDownloadUnlimited(progress.level) ? null : user.downloadCredits,
      warningCount: user.warningCount,
      // `WARNED` vẫn đăng nhập được (chỉ là đã từng bị cảnh báo); tài khoản khoá là `BANNED`.
      accountLocked: user.status === 'BANNED',
      warnings: warnings.map((warning) => ({
        reason: shorten(warning.reason, 200),
        at: displayDate(warning.createdAt),
      })),
      rank: totalStudents > 0 ? rankedAbove + 1 : null,
      totalStudents,
      topStudents: topStudents.map((student, index) => ({
        rank: index + 1,
        fullName: student.fullName,
        exp: student.exp,
      })),
      documents: {
        total: approved + pending,
        approved,
        pending,
        recent: documents.map((document) => ({
          title: shorten(document.title, 120),
          status: document.status === 'APPROVED' ? 'APPROVED' : 'PENDING',
          viewCount: document.viewCount,
          at: displayDate(document.createdAt),
        })),
      },
      notifications: {
        unread: personalUnread + broadcastUnread,
        recent: notifications.map((notification) => ({
          type: notification.type,
          label: NOTIFICATION_TYPE_LABEL[notification.type] ?? 'thông báo',
          title: shorten(notification.title, 120),
          message: shorten(notification.message, NOTIFICATION_MESSAGE_CHARS),
          // Tin chung đã đọc nằm ở `reads`; tin cá nhân ở `readAt`.
          unread: !(notification.readAt ?? notification.reads[0]?.readAt ?? null),
          at: displayDate(notification.createdAt),
        })),
      },
    };
  }
}
