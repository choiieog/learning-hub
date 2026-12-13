import { Injectable } from '@nestjs/common';
import { TRANSACTION_OPTIONS } from '../../../common/constants/transaction.constants';
import { Role } from '../../../common/enums/role.enum';
import { vietnamDayKey } from '../../../common/utils/day-key.util';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { StorageService } from '../../../infra/storage/storage.service';
import type { AiAdminOverview, AiSubmissionCounts } from '../ai.types';
import { collectDocumentText, type TextSourceFile } from '../search/document-text';

/**
 * Số liệu toàn hệ thống đưa vào prompt của **admin** (khối `<admin>`).
 *
 * Admin có toàn quyền tra cứu: số bài theo ngày, cả hàng chờ duyệt, hoạt động của từng
 * sinh viên. Vì model không truy cập DB, backend tổng hợp sẵn một ảnh chụp nhỏ mỗi câu hỏi:
 *
 * - đếm tài liệu theo trạng thái và số bài gửi trong 30 ngày (theo khung ngày + từng ngày);
 * - hàng chờ duyệt kèm metadata và một đoạn trích nội dung file để model nhận xét phù hợp;
 * - danh sách sinh viên (ưu tiên người mới đăng bài) kèm số bài theo khung, số cảnh báo,
 *   bài gần nhất.
 *
 * Để prompt gọn mà vẫn trả lời được câu hỏi kiểu "2 tuần qua", "tháng này", mỗi sinh viên
 * có sẵn số bài theo các khung (hôm nay / 7 / 14 / 30 ngày / tháng này) thay vì bắt model
 * cộng tay; danh sách ngày chi tiết chỉ giữ 8 ngày gần nhất cho các khoảng tuỳ ý.
 */

/** Số ngày gần nhất thống kê số bài gửi. */
const STATS_DAYS = 30;

/** Số ngày có bài liệt kê chi tiết cho mỗi sinh viên (các ngày còn lại đếm ở `daysHidden`). */
const STUDENT_DAY_ENTRIES = 8;

/** Số bài chờ duyệt liệt kê kèm chi tiết. */
const PENDING_ITEMS = 8;

/** Số bài chờ duyệt trích nội dung file (đọc/parse file tốn thời gian). */
const PENDING_EXCERPTS = 6;

/** Số tài liệu bị báo lỗi liệt kê trong `<admin>`. */
const REPORT_ITEMS = 8;

/** Số lý do gần nhất hiển thị cho mỗi tài liệu bị báo. */
const REPORT_REASONS = 2;

/** Số ký tự lý do báo lỗi đưa vào prompt. */
const REPORT_REASON_CHARS = 120;

/** Số ký tự trích từ mỗi tệp chờ duyệt — đủ để model nhận xét, không phình prompt. */
const EXCERPT_CHARS = 320;

/** Cache đoạn trích file chờ duyệt: file không đổi, không cần parse lại mỗi câu hỏi. */
const EXCERPT_TTL_MS = 10 * 60 * 1000;

/** Trần số entry cache để không giữ file của bài đã duyệt/xoá mãi. */
const EXCERPT_CACHE_LIMIT = 100;

/** Số sinh viên liệt kê trong prompt (đủ cho câu hỏi thường gặp, vẫn giữ prompt gọn). */
const STUDENT_ITEMS = 25;

/** Số bài gần nhất của mỗi sinh viên. */
const STUDENT_RECENT_DOCS = 2;

/** Trần số sinh viên đọc từ DB (đủ cho danh sách hiển thị; tổng vẫn đếm đủ). */
const STUDENT_SCAN_LIMIT = 500;

/** Trần số bài dùng để tính số bài theo ngày và theo sinh viên. */
const STATS_DOCUMENT_SCAN = 1500;

const DESCRIPTION_CHARS = 160;
const TITLE_CHARS = 120;

/** `yyyy-mm-dd` (giờ VN) → `dd/mm/yyyy`. */
function displayDate(date: Date): string {
  const [year, month, day] = vietnamDayKey(date).split('-');

  return `${day}/${month}/${year}`;
}

/** `yyyy-mm-dd` → `dd/mm/yyyy`. */
function displayDayKey(dayKey: string): string {
  const [year, month, day] = dayKey.split('-');

  return `${day}/${month}/${year}`;
}

function displayDateTime(date: Date): string {
  const [year, month, day] = vietnamDayKey(date).split('-');
  const time = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);

  return `${day}/${month}/${year} ${time}`;
}

function shorten(text: string, limit: number): string {
  const single = text.replace(/\s+/g, ' ').trim();

  return single.length > limit ? `${single.slice(0, limit).trimEnd()}…` : single;
}

/** 00:00 giờ VN của `days` ngày trước, đổi về Date UTC để so với `createdAt`. */
function startOfVietnamDaysAgo(days: number, now: Date): Date {
  const [year, month, day] = vietnamDayKey(now).split('-').map(Number);

  return new Date(
    Date.UTC(year, month - 1, day) - days * 24 * 60 * 60 * 1000 - 7 * 60 * 60 * 1000,
  );
}

/** 00:00 ngày 1 của tháng hiện tại (giờ VN). */
function startOfVietnamMonth(now: Date): Date {
  const [year, month] = vietnamDayKey(now).split('-').map(Number);

  return new Date(Date.UTC(year, month - 1, 1) - 7 * 60 * 60 * 1000);
}

export interface UsageWindows {
  todayStart: Date;
  weekStart: Date;
  twoWeeksStart: Date;
  /** Đầu cửa sổ `STATS_DAYS` ngày. */
  statsStart: Date;
  monthStart: Date;
  /** Mốc sớm nhất cần quét: "tháng này" có thể bắt đầu trước cửa sổ 30 ngày. */
  scanStart: Date;
}

/**
 * Các mốc thời gian dùng để đếm. Tách riêng để test được ranh giới tháng:
 * ngày 31 thì "tháng này" bắt đầu trước cửa sổ 30 ngày, nếu chỉ quét 30 ngày sẽ đếm thiếu.
 */
export function usageWindows(now: Date): UsageWindows {
  const statsStart = startOfVietnamDaysAgo(STATS_DAYS - 1, now);
  const monthStart = startOfVietnamMonth(now);

  return {
    todayStart: startOfVietnamDaysAgo(0, now),
    weekStart: startOfVietnamDaysAgo(6, now),
    twoWeeksStart: startOfVietnamDaysAgo(13, now),
    statsStart,
    monthStart,
    scanStart: monthStart < statsStart ? monthStart : statsStart,
  };
}

/** Khoá `yyyy-mm-dd` của `STATS_DAYS` ngày gần nhất, cũ → mới. */
function statsDayKeys(now: Date): string[] {
  return Array.from({ length: STATS_DAYS }, (_, index) =>
    vietnamDayKey(new Date(startOfVietnamDaysAgo(STATS_DAYS - 1 - index, now))),
  );
}

function statusLabel(status: string): string {
  switch (status) {
    case 'WARNED':
      return 'bị cảnh báo';
    case 'BANNED':
      return 'bị khoá';
    default:
      return 'hoạt động';
  }
}

const FILE_KIND_LABEL: Record<string, string> = {
  pdf: 'PDF',
  docx: 'DOCX',
  pptx: 'PPTX',
};

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatFiles(files: { name: string; mimeType: string; size: number }[]): string {
  if (files.length === 0) {
    return 'không có tệp';
  }

  return files
    .map((file) => {
      const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
      const kind = FILE_KIND_LABEL[extension] ?? file.mimeType;

      return `${shorten(file.name, 80)} (${kind}, ${formatSize(file.size)})`;
    })
    .join(', ');
}

/** Số mốc thời gian ≥ `from`. */
function countSince(stamps: Date[], from: Date): number {
  return stamps.filter((stamp) => stamp >= from).length;
}

@Injectable()
export class AdminOverviewService {
  private readonly excerptCache = new Map<string, { text: string; at: number }>();

  constructor(
    private readonly prisma: PrismaService,
    /** Đọc file qua driver đang bật; thiếu (test) thì trích text đọc đĩa. */
    private readonly storage?: StorageService,
  ) {}

  /** Ảnh chụp số liệu toàn hệ thống; chỉ gọi từ nhánh admin của `AiChatService`. */
  async load(): Promise<AiAdminOverview> {
    const now = new Date();
    const windows = usageWindows(now);

    const [documentGroups, pendingDocuments, userStatusGroups, students, recentDocuments] =
      await this.prisma.$transaction(
        [
          this.prisma.document.groupBy({
            by: ['authorId', 'status'],
            _count: { _all: true },
            _max: { createdAt: true },
          }),
          this.prisma.document.findMany({
            where: { status: 'PENDING' },
            orderBy: { createdAt: 'desc' },
            take: PENDING_ITEMS,
            select: {
              id: true,
              title: true,
              description: true,
              createdAt: true,
              author: { select: { fullName: true, email: true } },
              subject: { select: { code: true, name: true } },
              files: { select: { publicId: true, name: true, mimeType: true, size: true } },
            },
          }),
          this.prisma.user.groupBy({
            by: ['status'],
            where: { role: Role.USER, deletedAt: null },
            _count: { _all: true },
          }),
          this.prisma.user.findMany({
            where: { role: Role.USER, deletedAt: null },
            orderBy: { createdAt: 'asc' },
            take: STUDENT_SCAN_LIMIT,
            select: {
              id: true,
              fullName: true,
              email: true,
              status: true,
              warningCount: true,
              exp: true,
            },
          }),
          this.prisma.document.findMany({
            where: { createdAt: { gte: windows.scanStart } },
            orderBy: { createdAt: 'desc' },
            take: STATS_DOCUMENT_SCAN,
            select: { authorId: true, createdAt: true },
          }),
        ],
        TRANSACTION_OPTIONS,
      );

    // ---- đếm tài liệu toàn hệ thống + theo từng tác giả ----
    let totalDocuments = 0;
    let approvedDocuments = 0;
    let pendingTotal = 0;
    const perAuthor = new Map<
      string,
      { approved: number; pending: number; latest: Date | null }
    >();

    for (const group of documentGroups) {
      const count = group._count._all;
      totalDocuments += count;

      if (group.status === 'APPROVED') {
        approvedDocuments += count;
      } else if (group.status === 'PENDING') {
        pendingTotal += count;
      }

      const entry = perAuthor.get(group.authorId) ?? {
        approved: 0,
        pending: 0,
        latest: null,
      };

      if (group.status === 'APPROVED') {
        entry.approved += count;
      } else if (group.status === 'PENDING') {
        entry.pending += count;
      }

      const createdAt = group._max.createdAt;
      if (createdAt && (!entry.latest || createdAt > entry.latest)) {
        entry.latest = createdAt;
      }

      perAuthor.set(group.authorId, entry);
    }

    // ---- số bài theo ngày và mốc thời gian từng sinh viên ----
    const perDay = new Map<string, number>();
    const authorStamps = new Map<string, Date[]>();
    const authorDays = new Map<string, Map<string, number>>();

    for (const document of recentDocuments) {
      const dayKey = vietnamDayKey(document.createdAt);
      perDay.set(dayKey, (perDay.get(dayKey) ?? 0) + 1);

      const stamps = authorStamps.get(document.authorId) ?? [];
      stamps.push(document.createdAt);
      authorStamps.set(document.authorId, stamps);

      const days = authorDays.get(document.authorId) ?? new Map<string, number>();
      days.set(dayKey, (days.get(dayKey) ?? 0) + 1);
      authorDays.set(document.authorId, days);
    }

    const submissionCounts = (stamps: Date[]): AiSubmissionCounts => ({
      today: countSince(stamps, windows.todayStart),
      last7Days: countSince(stamps, windows.weekStart),
      last14Days: countSince(stamps, windows.twoWeeksStart),
      last30Days: countSince(stamps, windows.statsStart),
      thisMonth: countSince(stamps, windows.monthStart),
    });

    // ---- đoạn trích nội dung cho các bài chờ duyệt mới nhất ----
    const pendingItems = await Promise.all(
      pendingDocuments.map(async (document, index) => ({
        title: shorten(document.title, TITLE_CHARS),
        author: document.author.fullName,
        email: document.author.email,
        subject: `${document.subject.name} (${document.subject.code})`,
        at: displayDate(document.createdAt),
        description: document.description?.trim()
          ? shorten(document.description, DESCRIPTION_CHARS)
          : '(chưa có mô tả)',
        files: formatFiles(document.files),
        excerpt:
          index < PENDING_EXCERPTS ? await this.excerptFor(document) : '(chưa trích trong lượt này)',
      })),
    );

    // ---- tài liệu bị báo lỗi: số lượt thật + lý do mới nhất ----
    const reportGroups = await this.prisma.documentReport.groupBy({
      by: ['documentId'],
      _count: { _all: true },
      _max: { createdAt: true },
    });
    const reportTotals = reportGroups.reduce(
      (sum, group) => sum + group._count._all,
      0,
    );
    const topReportGroups = [...reportGroups]
      .sort(
        (left, right) =>
          (right._max.createdAt?.getTime() ?? 0) - (left._max.createdAt?.getTime() ?? 0),
      )
      .slice(0, REPORT_ITEMS);
    const reportItems = await this.reportItemsFor(
      topReportGroups.map((group) => group.documentId),
    );
    const reportById = new Map(
      topReportGroups.map((group) => [group.documentId, group]),
    );

    // ---- danh sách sinh viên: ưu tiên người mới đăng bài ----
    const sortedStudents = [...students].sort((left, right) => {
      const leftLatest = perAuthor.get(left.id)?.latest?.getTime() ?? 0;
      const rightLatest = perAuthor.get(right.id)?.latest?.getTime() ?? 0;

      if (leftLatest !== rightLatest) {
        return rightLatest - leftLatest;
      }

      return right.exp - left.exp;
    });
    const listedStudents = sortedStudents.slice(0, STUDENT_ITEMS);
    const latestDocuments = await this.latestDocumentsFor(
      listedStudents.map((student) => student.id),
    );

    let warnedStudents = 0;
    let bannedStudents = 0;
    let studentTotal = 0;

    for (const group of userStatusGroups) {
      studentTotal += group._count._all;

      if (group.status === 'WARNED') {
        warnedStudents += group._count._all;
      } else if (group.status === 'BANNED') {
        bannedStudents += group._count._all;
      }
    }

    return {
      generatedAt: displayDateTime(now),
      students: {
        total: studentTotal,
        warned: warnedStudents,
        banned: bannedStudents,
      },
      documents: {
        total: totalDocuments,
        approved: approvedDocuments,
        pending: pendingTotal,
      },
      submissions: {
        ...submissionCounts(recentDocuments.map((document) => document.createdAt)),
        thisMonthFrom: `01/${vietnamDayKey(now).slice(5, 7)}`,
        byDay: statsDayKeys(now).map((dayKey) => ({
          at: displayDayKey(dayKey),
          count: perDay.get(dayKey) ?? 0,
        })),
      },
      pending: { total: pendingTotal, items: pendingItems },
      studentsList: listedStudents.map((student) => {
        const stats = perAuthor.get(student.id);
        const days = authorDays.get(student.id) ?? new Map<string, number>();
        const sortedDays = [...days.entries()].sort((left, right) =>
          right[0].localeCompare(left[0]),
        );
        const listedDays = sortedDays.slice(0, STUDENT_DAY_ENTRIES);

        return {
          fullName: student.fullName,
          email: student.email,
          status: statusLabel(student.status),
          total: (stats?.approved ?? 0) + (stats?.pending ?? 0),
          approved: stats?.approved ?? 0,
          pending: stats?.pending ?? 0,
          warningCount: student.warningCount,
          exp: student.exp,
          submitted: submissionCounts(authorStamps.get(student.id) ?? []),
          days: listedDays.map(([dayKey, count]) => ({
            at: displayDayKey(dayKey),
            count,
          })),
          daysHidden: sortedDays.length - listedDays.length,
          recent: (latestDocuments.get(student.id) ?? []).map((document) => ({
            title: shorten(document.title, TITLE_CHARS),
            status: document.status === 'APPROVED' ? ('APPROVED' as const) : ('PENDING' as const),
            at: displayDate(document.createdAt),
          })),
        };
      }),
      studentsListMore: Math.max(0, studentTotal - listedStudents.length),
      reports: {
        documents: reportGroups.length,
        total: reportTotals,
        items: reportItems.flatMap((item) => {
          const group = reportById.get(item.id);

          if (!group) {
            return [];
          }

          return [
            {
              title: shorten(item.title, TITLE_CHARS),
              subject: `${item.subject.name} (${item.subject.code})`,
              reportCount: group._count._all,
              lastReportedAt: group._max.createdAt
                ? displayDateTime(group._max.createdAt)
                : '',
              reasons: item.reports.map((report) => ({
                reporter: report.reporter,
                at: displayDateTime(report.createdAt),
                reason: shorten(report.reason, REPORT_REASON_CHARS),
              })),
            },
          ];
        }),
      },
    };
  }

  /**
   * Tài liệu bị báo (tiêu đề, môn) và vài lý do mới nhất của mỗi tài liệu.
   * Chỉ đọc tối đa `REPORT_ITEMS` tài liệu để prompt gọn.
   */
  private async reportItemsFor(documentIds: string[]): Promise<
    {
      id: string;
      title: string;
      subject: { code: string; name: string };
      reports: { reporter: string; reason: string; createdAt: Date }[];
    }[]
  > {
    if (documentIds.length === 0) {
      return [];
    }

    const [documents, reports] = await this.prisma.$transaction(
      [
        this.prisma.document.findMany({
          where: { id: { in: documentIds } },
          select: {
            id: true,
            title: true,
            subject: { select: { code: true, name: true } },
          },
        }),
        this.prisma.documentReport.findMany({
          where: { documentId: { in: documentIds } },
          orderBy: { createdAt: 'desc' },
          select: {
            documentId: true,
            reason: true,
            createdAt: true,
            reporter: { select: { fullName: true } },
          },
        }),
      ],
      TRANSACTION_OPTIONS,
    );

    return documents.map((document) => ({
      id: document.id,
      title: document.title,
      subject: document.subject,
      reports: reports
        .filter((report) => report.documentId === document.id)
        .slice(0, REPORT_REASONS)
        .reverse()
        .map((report) => ({
          reporter: report.reporter.fullName,
          reason: report.reason,
          createdAt: report.createdAt,
        })),
    }));
  }

  /**
   * Hai bài gần nhất của từng sinh viên trong danh sách — 25 truy vấn nhỏ theo index
   * `Document.authorId`. Không dùng một truy vấn `take` chung vì một người đăng rất nhiều
   * sẽ chiếm hết hạn mức và những người sau mất phần "gần nhất".
   */
  private async latestDocumentsFor(
    authorIds: string[],
  ): Promise<Map<string, { title: string; status: string; createdAt: Date }[]>> {
    if (authorIds.length === 0) {
      return new Map();
    }

    const entries = await Promise.all(
      authorIds.map(async (authorId) => {
        const documents = await this.prisma.document.findMany({
          where: { authorId },
          orderBy: { createdAt: 'desc' },
          take: STUDENT_RECENT_DOCS,
          select: { title: true, status: true, createdAt: true },
        });

        return [authorId, documents] as const;
      }),
    );

    return new Map(entries);
  }

  /**
   * Đoạn đầu nội dung file chờ duyệt, đã cache. Bài chưa duyệt chưa được index nên
   * không có chunk để truy hồi — đây là cách duy nhất để model nhận xét nội dung.
   */
  private async excerptFor(document: {
    id: string;
    files: TextSourceFile[];
  }): Promise<string> {
    const cached = this.excerptCache.get(document.id);

    if (cached && Date.now() - cached.at < EXCERPT_TTL_MS) {
      return cached.text;
    }

    let text = '';

    try {
      const raw = await collectDocumentText(
        document.files,
        this.storage?.readBytes.bind(this.storage),
      );
      text = raw ? shorten(raw, EXCERPT_CHARS) : '';
    } catch {
      text = '';
    }

    if (this.excerptCache.size >= EXCERPT_CACHE_LIMIT) {
      this.excerptCache.clear();
    }

    this.excerptCache.set(document.id, { text, at: Date.now() });

    return text;
  }
}
