import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  downloadRewardForLevel,
  isDownloadUnlimited,
} from '../../common/constants/download.constants';
import { TRANSACTION_OPTIONS } from '../../common/constants/transaction.constants';
import {
  DEFAULT_PAGE,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from '../../common/dto/pagination-query.dto';
import { DocumentStatus } from '../../common/enums/document-status.enum';
import { Role } from '../../common/enums/role.enum';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { vietnamDayKey } from '../../common/utils/day-key.util';
import { DownloadReason, ExpReason, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService } from '../../infra/storage/storage.service';
import { AiIndexService } from '../ai/search/ai-index.service';
import { EXP_RULES } from '../gamification/gamification.constants';
import { GamificationService } from '../gamification/gamification.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import {
  CreateDocumentDto,
  DocumentFileInputDto,
} from './dto/create-document.dto';
import { ListDocumentsQueryDto } from './dto/list-documents-query.dto';

const SORTABLE_FIELDS = ['createdAt', 'viewCount', 'ratingAvg'] as const;
const DOCUMENT_FILE_EXTENSIONS = ['pdf', 'docx', 'pptx'] as const;

/** Metadata file lấy từ `UploadedFile` để ghi vào `DocumentFile`. */
type ResolvedDocumentFile = {
  url: string;
  publicId: string;
  name: string;
  size: number;
  mimeType: string;
};
type SortableField = (typeof SORTABLE_FIELDS)[number];

/** Chỉ các cột cần cho danh sách và trang chi tiết. */
const DOCUMENT_SUMMARY_SELECT = {
  id: true,
  title: true,
  description: true,
  status: true,
  viewCount: true,
  ratingAvg: true,
  ratingCount: true,
  createdAt: true,
  publishedAt: true,
  subject: { select: { id: true, code: true, name: true } },
  author: {
    select: {
      id: true,
      fullName: true,
      avatarUrl: true,
      level: true,
      avatarFrame: { select: { assetUrl: true } },
    },
  },
  files: {
    select: {
      url: true,
      publicId: true,
      name: true,
      size: true,
      mimeType: true,
    },
  },
} satisfies Prisma.DocumentSelect;

export interface DocumentSummary {
  id: string;
  title: string;
  description: string | null;
  status: DocumentStatus;
  viewCount: number;
  ratingAvg: number;
  ratingCount: number;
  createdAt: Date;
  publishedAt: Date | null;
  subject: { id: string; code: string; name: string };
  author: {
    id: string;
    fullName: string;
    avatarUrl: string | null;
    /** Giá trị CSS `background` của khung avatar đang dùng (null = không khung). */
    avatarFrameUrl: string | null;
    level: number;
  };
  files: {
    url: string;
    publicId: string | null;
    name: string;
    size: number;
    mimeType: string;
  }[];
  /** true khi người xem đã báo lỗi tài liệu này và admin chưa xử lý. */
  reportedByMe?: boolean;
}

export interface DocumentDetail extends DocumentSummary {
  /** true khi lượt xem lần này được tính; false khi hôm nay đã tính rồi. */
  viewCountedToday: boolean;
}

export interface PaginatedDocuments {
  items: DocumentSummary[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

/** Số lượt tải còn lại sau một lượt tải; `null` = không giới hạn. */
export interface DownloadQuota {
  remaining: number | null;
}

/** Một lượt báo lỗi của sinh viên, kèm người gửi. */
export interface DocumentReportReason {
  id: string;
  reason: string;
  createdAt: Date;
  reporter: {
    id: string;
    fullName: string;
    avatarUrl: string | null;
    /** Giá trị CSS `background` của khung avatar đang dùng (null = không khung). */
    avatarFrameUrl: string | null;
  };
}

/** Tài liệu bị báo lỗi, gộp mọi lượt báo của tài liệu đó. */
export interface ReportedDocument {
  document: DocumentSummary;
  reportCount: number;
  lastReportedAt: Date;
  reports: DocumentReportReason[];
}

export interface PaginatedReports {
  items: ReportedDocument[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

/**
 * Nghiệp vụ tài liệu.
 *
 * Đã làm: findAll (danh sách công khai + tìm kiếm/lọc/phân trang),
 *   findMine (tài liệu của tôi, mọi trạng thái),
 *   findOneAndRegisterView (chi tiết + đếm lượt xem, mỗi người 1 lượt/ngày),
 *   create (đăng tài liệu → PENDING chờ duyệt),
 *   reject (admin từ chối → xoá hẳn bài kèm thông báo lý do),
 *   removeOwn (sinh viên tự xoá hẳn tài liệu của mình).
 */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly gamification: GamificationService,
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly aiIndex: AiIndexService,
  ) {}

  /** GET /api/documents — chỉ tài liệu APPROVED. */
  findAll(query: ListDocumentsQueryDto, viewerId?: string): Promise<PaginatedDocuments> {
    return this.listDocuments({ ...query, status: DocumentStatus.APPROVED }, viewerId);
  }

  /** GET /api/documents/mine — mọi tài liệu của chính người dùng, không lọc theo trạng thái. */
  async findMine(
    authorId: string,
    query: ListDocumentsQueryDto,
  ): Promise<PaginatedDocuments> {
    const page = Math.max(1, Number(query.page) || DEFAULT_PAGE);
    const limit = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Number(query.limit) || DEFAULT_PAGE_SIZE),
    );

    const where: Prisma.DocumentWhereInput = { authorId };
    if (query.status) {
      where.status = query.status;
    }

    const [total, items] = await this.prisma.$transaction([
      this.prisma.document.count({ where }),
      this.prisma.document.findMany({
        where,
        orderBy: parseSort(query.sort),
        skip: (page - 1) * limit,
        take: limit,
        select: DOCUMENT_SUMMARY_SELECT,
      }),
    ], TRANSACTION_OPTIONS);

    return {
      items: items.map(toDocumentSummary),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Chi tiết tài liệu + ghi nhận lượt xem.
   *
   * Chống spam bằng bảng DocumentView với unique (documentId, viewerKey, dayKey):
   * một người chỉ được tính 1 lượt xem / tài liệu / ngày (dayKey theo giờ Việt Nam).
   * Tài liệu chưa duyệt chỉ chủ bài và admin xem được; người khác nhận 404
   * thay vì 403 để không lộ sự tồn tại của tài liệu.
   */
  async findOneAndRegisterView(
    documentId: string,
    viewer: AuthenticatedUser,
  ): Promise<DocumentDetail> {
    const document = await this.prisma.document.findFirst({
      where: { id: documentId },
      select: DOCUMENT_SUMMARY_SELECT,
    });

    if (!document) {
      throw new NotFoundException('Không tìm thấy tài liệu');
    }

    const isOwner = document.author.id === viewer.id;
    const isAdmin = viewer.role === Role.ADMIN;

    if (document.status !== DocumentStatus.APPROVED && !isOwner && !isAdmin) {
      throw new NotFoundException('Không tìm thấy tài liệu');
    }

    let viewCount = document.viewCount;
    let viewCountedToday = false;

    // Bài chờ duyệt / bị từ chối không được tính lượt xem.
    if (document.status === DocumentStatus.APPROVED) {
      const dayKey = vietnamDayKey();

      try {
        const [, updated] = await this.prisma.$transaction([
          this.prisma.documentView.create({
            data: { documentId, viewerKey: viewer.id, dayKey },
          }),
          this.prisma.document.update({
            where: { id: documentId },
            data: { viewCount: { increment: 1 } },
            select: { viewCount: true },
          }),
        ], TRANSACTION_OPTIONS);

        viewCount = updated.viewCount;
        viewCountedToday = true;
      } catch (error) {
        // Đụng unique (documentId, viewerKey, dayKey): hôm nay đã tính lượt của người này.
        if (!isUniqueConstraintError(error)) {
          throw error;
        }
      }
    }

    // Tác giả nhận EXP cho lượt xem hợp lệ; tự xem bài mình không cộng để tránh farm EXP.
    if (viewCountedToday && !isOwner) {
      await this.gamification.award({
        userId: document.author.id,
        delta: EXP_RULES.VIEW,
        reason: ExpReason.VIEW,
        refId: documentId,
      });
    }

    return this.toDetail(document, { viewCountedToday, viewCount });
  }

  /**
   * Đăng tài liệu: luôn vào PENDING, chỉ chủ bài và admin thấy cho tới khi duyệt.
   * File phải do POST /api/uploads trả về để không nhận URL lạ trong body.
   */
  async create(
    authorId: string,
    dto: CreateDocumentDto,
  ): Promise<DocumentSummary> {
    const subject = await this.prisma.subject.findFirst({
      where: { id: dto.subjectId },
      select: { id: true },
    });

    if (!subject) {
      throw new BadRequestException('Môn học không tồn tại hoặc đã bị xoá.');
    }

    const files = await this.resolveFileInputs(dto.files, authorId);

    await this.assertUploadsEnabled();

    // Tạo bài + đánh dấu file đã dùng trong cùng transaction: một file không thể
    // bị hai tài liệu cùng tham chiếu, và không có bài nào trỏ tới file "ma".
    const created = await this.prisma.$transaction(async (tx) => {
      const document = await tx.document.create({
        data: {
          title: dto.title.trim(),
          description: dto.description?.trim() || null,
          status: DocumentStatus.PENDING,
          subjectId: subject.id,
          authorId,
          files: { create: files },
        },
        select: DOCUMENT_SUMMARY_SELECT,
      });

      await this.markFilesUsed(tx, files, document.id, authorId);

      return document;
    }, TRANSACTION_OPTIONS);

    return toDocumentSummary(created);
  }

  /**
   * DELETE /api/documents/:id — chủ bài xoá hẳn tài liệu của mình.
   *
   * Xoá cứng để `DocumentFile`, `DocumentView` và `Rating` bị dọn theo cascade khai báo
   * trong schema — không còn rating/bình luận mồ côi của bài đã xoá. Admin gỡ bài vi phạm
   * cũng xoá hẳn, kèm thông báo cho tác giả (`removeByAdmin`).
   * Người khác nhận 403 (bài đã duyệt vốn công khai nên không cần giấu sự tồn tại).
   * `deletedAt` đã bị bỏ khỏi schema: mọi đường xoá đều xoá cứng nên không còn bản ghi mềm.
   */
  async removeOwn(documentId: string, userId: string): Promise<{ id: string }> {
    const document = await this.prisma.document.findFirst({
      where: { id: documentId },
      select: {
        id: true,
        authorId: true,
        files: { select: { publicId: true } },
      },
    });

    if (!document) {
      throw new NotFoundException('Không tìm thấy tài liệu');
    }

    if (document.authorId !== userId) {
      throw new ForbiddenException('Bạn chỉ có thể xoá tài liệu của mình.');
    }

    // Xoá cứng: cascade dọn DocumentFile, DocumentView và Rating của bài.
    await this.prisma.document.delete({ where: { id: documentId } });

    await this.deleteStoredFiles(document.files.map((file) => file.publicId));

    return { id: documentId };
  }

  /**
   * POST /api/documents/:id/reports — sinh viên báo lỗi tài liệu đã duyệt.
   * Mỗi người chỉ báo một lần cho mỗi tài liệu (unique documentId + reporterId);
   * tài liệu chưa duyệt hoặc của chính người gửi thì không nhận báo lỗi.
   */
  async report(
    documentId: string,
    reporterId: string,
    reason: string,
  ): Promise<{ id: string }> {
    const document = await this.prisma.document.findFirst({
      where: { id: documentId },
      select: { id: true, status: true, authorId: true },
    });

    if (!document || document.status !== DocumentStatus.APPROVED) {
      throw new NotFoundException('Không tìm thấy tài liệu');
    }

    if (document.authorId === reporterId) {
      throw new BadRequestException(
        'Bạn không thể báo lỗi tài liệu của chính mình.',
      );
    }

    try {
      const created = await this.prisma.documentReport.create({
        data: { documentId, reporterId, reason: reason.trim() },
        select: { id: true },
      });

      return created;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('Bạn đã báo lỗi tài liệu này rồi.');
      }

      throw error;
    }
  }

  /**
   * POST /api/documents/:id/download — ghi nhận một lượt tải.
   *
   * Trừ 1 lượt cho mọi lần tải, kể cả tải lại đúng tệp vừa tải. Không trừ khi tải bài
   * của chính mình, khi là admin, hoặc khi cấp đã đạt mức không giới hạn.
   * Câu UPDATE có điều kiện `downloadCredits > 0` nên hai tab bấm cùng lúc không thể
   * trừ âm: một tab nhận 403, tab kia được tính lượt.
   */
  async registerDownload(
    documentId: string,
    viewer: AuthenticatedUser,
  ): Promise<DownloadQuota> {
    const document = await this.prisma.document.findFirst({
      where: { id: documentId },
      select: { status: true, authorId: true },
    });

    if (!document) {
      throw new NotFoundException('Không tìm thấy tài liệu');
    }

    const isOwner = document.authorId === viewer.id;
    const isAdmin = viewer.role === Role.ADMIN;

    if (document.status !== DocumentStatus.APPROVED && !isOwner && !isAdmin) {
      throw new NotFoundException('Không tìm thấy tài liệu');
    }

    const user = await this.prisma.user.findFirst({
      where: { id: viewer.id, deletedAt: null },
      select: { level: true, downloadCredits: true },
    });

    if (!user) {
      throw new NotFoundException('Không tìm thấy tài khoản');
    }

    // Bài của mình, admin và cấp không giới hạn: tải tự do, không trừ lượt.
    if (isOwner || isAdmin || isDownloadUnlimited(user.level)) {
      const unlimited = isAdmin || isDownloadUnlimited(user.level);

      return { remaining: unlimited ? null : user.downloadCredits };
    }

    // Số dư và dòng sổ nằm cùng một transaction: không thể trừ lượt mà thiếu log,
    // hoặc có log trừ mà số dư không đổi.
    const remaining = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id: viewer.id, downloadCredits: { gt: 0 } },
        data: { downloadCredits: { decrement: 1 } },
      });

      if (count === 0) {
        return null;
      }

      await tx.downloadLog.create({
        data: {
          userId: viewer.id,
          delta: -1,
          reason: DownloadReason.DOWNLOAD,
          refId: documentId,
        },
      });

      const after = await tx.user.findUnique({
        where: { id: viewer.id },
        select: { downloadCredits: true },
      });

      return after?.downloadCredits ?? 0;
    }, TRANSACTION_OPTIONS);

    if (remaining === null) {
      throw new ForbiddenException({
        message:
          'Bạn đã hết lượt tải tài liệu. Đăng tài liệu và chờ admin duyệt để có thêm lượt.',
        code: 'NO_DOWNLOAD_CREDITS',
      });
    }

    return { remaining };
  }

  /**
   * GET /api/admin/reports — tài liệu bị báo lỗi, gộp theo tài liệu,
   * mới báo gần nhất lên trước.
   */
  async findReports(query: ListDocumentsQueryDto): Promise<PaginatedReports> {
    const page = Math.max(1, Number(query.page) || DEFAULT_PAGE);
    const limit = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Number(query.limit) || DEFAULT_PAGE_SIZE),
    );

    // Card chat của admin trỏ thẳng một tài liệu: trả đúng thẻ đó, khỏi phải dò trang.
    if (query.documentId) {
      const [document, reports] = await this.prisma.$transaction(
        [
          this.prisma.document.findFirst({
            where: { id: query.documentId },
            select: DOCUMENT_SUMMARY_SELECT,
          }),
          this.prisma.documentReport.findMany({
            where: { documentId: query.documentId },
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              reason: true,
              createdAt: true,
              reporter: {
                select: {
                  id: true,
                  fullName: true,
                  avatarUrl: true,
                  avatarFrame: { select: { assetUrl: true } },
                },
              },
            },
          }),
        ],
        TRANSACTION_OPTIONS,
      );

      if (!document || reports.length === 0) {
        return {
          items: [],
          meta: { page: 1, limit, total: 0, totalPages: 0 },
        };
      }

      return {
        items: [
          {
            document: toDocumentSummary(document),
            reportCount: reports.length,
            lastReportedAt: reports[reports.length - 1].createdAt,
            reports: reports.map((report) => {
              const { avatarFrame, ...reporter } = report.reporter;

              return {
                id: report.id,
                reason: report.reason,
                createdAt: report.createdAt,
                reporter: { ...reporter, avatarFrameUrl: avatarFrame?.assetUrl ?? null },
              };
            }),
          },
        ],
        meta: { page: 1, limit, total: 1, totalPages: 1 },
      };
    }

    const [totals, groups] = await this.prisma.$transaction([
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT count(DISTINCT "documentId")::int AS total
        FROM "DocumentReport"
      `,
      this.prisma.$queryRaw<
        { documentId: string; reportCount: number; lastReportedAt: Date }[]
      >`
        SELECT
          "documentId",
          count(*)::int AS "reportCount",
          max("createdAt") AS "lastReportedAt"
        FROM "DocumentReport"
        GROUP BY "documentId"
        ORDER BY min("createdAt") ASC, "documentId" ASC
        LIMIT ${limit} OFFSET ${(page - 1) * limit}
      `,
    ], TRANSACTION_OPTIONS);

    const total = totals[0]?.total ?? 0;
    const ids = groups.map((group) => group.documentId);

    if (ids.length === 0) {
      return {
        items: [],
        meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      };
    }

    const [documents, reports] = await this.prisma.$transaction([
      this.prisma.document.findMany({
        where: { id: { in: ids } },
        select: DOCUMENT_SUMMARY_SELECT,
      }),
      this.prisma.documentReport.findMany({
        where: { documentId: { in: ids } },
        // Người báo trước nằm trước để admin đọc phản hồi theo thứ tự thời gian.
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          reason: true,
          createdAt: true,
          documentId: true,
          reporter: {
            select: {
              id: true,
              fullName: true,
              avatarUrl: true,
              avatarFrame: { select: { assetUrl: true } },
            },
          },
        },
      }),
    ], TRANSACTION_OPTIONS);

    const documentMap = new Map(
      documents.map((document) => [document.id, toDocumentSummary(document)]),
    );

    const items: ReportedDocument[] = [];
    for (const group of groups) {
      const document = documentMap.get(group.documentId);
      if (!document) {
        continue;
      }

      items.push({
        document,
        reportCount: group.reportCount,
        lastReportedAt: group.lastReportedAt,
        reports: reports
          .filter((report) => report.documentId === group.documentId)
          .map((report) => {
            const { avatarFrame, ...reporter } = report.reporter;

            return {
              id: report.id,
              reason: report.reason,
              createdAt: report.createdAt,
              reporter: { ...reporter, avatarFrameUrl: avatarFrame?.assetUrl ?? null },
            };
          }),
      });
    }

    return {
      items,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * DELETE /api/admin/reports/:documentId — admin bỏ qua mọi báo lỗi của một tài liệu.
   * Tài liệu vẫn giữ nguyên; xoá tài liệu vi phạm thì dùng DELETE /api/admin/documents/:id.
   */
  async dismissReports(documentId: string): Promise<{ deleted: number }> {
    const { count } = await this.prisma.documentReport.deleteMany({
      where: { documentId },
    });

    return { deleted: count };
  }

  /** Hàng chờ duyệt của admin, lọc theo status. */
  findForModeration(query: ListDocumentsQueryDto): Promise<PaginatedDocuments> {
    return this.listDocuments({ ...query, status: query.status });
  }

  /**
   * Duyệt tài liệu: PENDING → APPROVED, gán publishedAt để xuất hiện trong danh sách công khai.
   * Duyệt lại bài đã duyệt trả 400 để tránh đổi publishedAt ngoài ý muốn.
   */
  async approve(documentId: string): Promise<DocumentDetail> {
    const document = await this.prisma.document.findFirst({
      where: { id: documentId },
      select: { id: true, status: true },
    });

    if (!document) {
      throw new NotFoundException('Không tìm thấy tài liệu');
    }

    if (document.status === DocumentStatus.APPROVED) {
      throw new BadRequestException('Tài liệu này đã được duyệt.');
    }

    // Đổi trạng thái + thông báo + EXP cùng một transaction: hoặc cả ba cùng xảy ra,
    // hoặc không cái nào — tránh bài đã duyệt mà tác giả không có thông báo/EXP.
    const updated = await this.prisma.$transaction(async (tx) => {
      const document = await tx.document.update({
        where: { id: documentId },
        data: {
          status: DocumentStatus.APPROVED,
          publishedAt: new Date(),
        },
        select: DOCUMENT_SUMMARY_SELECT,
      });

      await this.notifications.notifyApproved(
        {
          id: document.id,
          title: document.title,
          authorId: document.author.id,
        },
        tx,
      );

      const award = await this.gamification.award(
        {
          userId: document.author.id,
          delta: EXP_RULES.DOCUMENT_APPROVED,
          reason: ExpReason.DOCUMENT_APPROVED,
          refId: document.id,
        },
        tx,
      );

      // Thưởng lượt tải theo cấp của tác giả sau khi cộng EXP của bài vừa duyệt — cùng
      // cấp mà trang hồ sơ đang hiện. Cấp không giới hạn (từ cấp 10) thì không cần cộng.
      const reward = downloadRewardForLevel(award.level);

      if (reward !== null) {
        await tx.user.update({
          where: { id: document.author.id },
          data: { downloadCredits: { increment: reward } },
        });

        // Sổ lượt tải: một dòng cho mỗi lần cộng, kèm bài vừa được duyệt.
        await tx.downloadLog.create({
          data: {
            userId: document.author.id,
            delta: reward,
            reason: DownloadReason.DOCUMENT_APPROVED,
            refId: document.id,
          },
        });
      }

      return document;
    }, TRANSACTION_OPTIONS);

    // Index cho trợ lý AI sau khi đã commit: bài đã duyệt không được rollback
    // chỉ vì Gemini lỗi hay thiếu key.
    await this.indexForAi(updated.id);

    return this.toDetail(updated, { viewCountedToday: false });
  }

  /**
   * Từ chối tài liệu: xoá cứng (cascade dọn file, lượt xem, rating) và báo cho tác giả
   * kèm lý do. Thông báo nằm cùng transaction nên bài không thể biến mất mà tác giả
   * không biết vì sao; thông báo không kèm link vì bài đã không còn để mở.
   */
  async reject(documentId: string, reason: string): Promise<{ id: string }> {
    const document = await this.prisma.document.findFirst({
      where: { id: documentId },
      select: {
        id: true,
        title: true,
        authorId: true,
        files: { select: { publicId: true } },
      },
    });

    if (!document) {
      throw new NotFoundException('Không tìm thấy tài liệu');
    }

    await this.prisma.$transaction(async (tx) => {
      await this.notifications.notifyRejected(
        {
          id: document.id,
          title: document.title,
          authorId: document.authorId,
        },
        reason,
        tx,
      );

      await tx.document.delete({ where: { id: documentId } });
    }, TRANSACTION_OPTIONS);

    await this.deleteStoredFiles(document.files.map((file) => file.publicId));

    return { id: documentId };
  }

  /**
   * Admin gỡ bài vi phạm: xoá hẳn tài liệu (cascade dọn file, lượt xem, rating) và báo
   * cho tác giả. Thông báo nằm cùng transaction nên bài không thể biến mất mà tác giả
   * không biết; thông báo không kèm link vì bài đã không còn để mở.
   */
  async removeByAdmin(
  documentId: string,
  reason: string | null = null,
): Promise<{ id: string }> {
  const document = await this.prisma.document.findFirst({
    where: { id: documentId },
    select: {
      id: true,
      title: true,
      authorId: true,
      files: { select: { publicId: true } },
    },
  });

  if (!document) {
    throw new NotFoundException('Không tìm thấy tài liệu');
  }

  await this.prisma.$transaction(async (tx) => {
    await tx.document.delete({ where: { id: documentId } });

    await this.notifications.notifyDeleted(
      { id: document.id, title: document.title, authorId: document.authorId },
      reason,
      tx,
    );
  }, TRANSACTION_OPTIONS);

  await this.deleteStoredFiles(document.files.map((file) => file.publicId));

  return { id: documentId };
}
  /**
   * Tạo index AI cho tài liệu vừa duyệt. Lỗi được nuốt (chỉ log) vì duyệt bài là
   * nghiệp vụ chính; tài liệu có thể index bù bằng `npm run ai:index`.
   */
  private async indexForAi(documentId: string): Promise<void> {
    try {
      const result = await this.aiIndex.indexDocument(documentId);

      if (result.status === 'skipped') {
        this.logger.warn(
          `Chưa index được tài liệu ${documentId} cho trợ lý AI: ${result.reason ?? 'không rõ'}`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Lỗi index trợ lý AI cho tài liệu ${documentId}: ${String(error)}`,
      );
    }
  }

  /** Admin tắt "cho phép đăng tài liệu" trong cấu hình hệ thống → chặn tạo bài mới. */
  private async assertUploadsEnabled(): Promise<void> {
    if (!(await this.settings.isUploadEnabled())) {
      throw new ForbiddenException(
        'Hiện tại hệ thống đang tạm khoá đăng tài liệu. Vui lòng quay lại sau.',
      );
    }
  }

  /**
   * Client chỉ gửi `publicId`; metadata (url/name/size/mimeType) đọc từ `UploadedFile`
   * nên không thể bịa. `markFilesUsed` chặn file đã gắn tài liệu khác, kể cả khi hai
   * request đồng thời cùng tham chiếu một file.
   */
  private async resolveFileInputs(
    files: DocumentFileInputDto[],
    ownerId: string,
  ): Promise<ResolvedDocumentFile[]> {
    const resolved: ResolvedDocumentFile[] = [];

    for (const { publicId } of files) {
      const record = await this.prisma.uploadedFile.findFirst({
        where: { publicId, ownerId },
        select: {
          url: true,
          publicId: true,
          name: true,
          size: true,
          mimeType: true,
        },
      });

      if (!record) {
        throw new BadRequestException(
          `File ${publicId} không tồn tại hoặc không phải do bạn tải lên.`,
        );
      }

      const extension = record.name.split('.').pop()?.toLowerCase() ?? '';
      if (
        !DOCUMENT_FILE_EXTENSIONS.includes(extension as 'pdf' | 'docx' | 'pptx')
      ) {
        throw new BadRequestException(
          `"${record.name}": chỉ nhận file PDF, DOCX, PPTX.`,
        );
      }

      resolved.push(record);
    }

    return resolved;
  }

  /** Gắn file vào tài liệu; nếu file vừa bị dùng ở request khác thì rollback cả transaction. */
  private async markFilesUsed(
    tx: Prisma.TransactionClient,
    files: { publicId: string }[],
    documentId: string,
    ownerId: string,
  ): Promise<void> {
    if (files.length === 0) {
      return;
    }

    const publicIds = files.map((file) => file.publicId);
    const { count } = await tx.uploadedFile.updateMany({
      where: { publicId: { in: publicIds }, ownerId, documentId: null },
      data: { documentId },
    });

    if (count !== publicIds.length) {
      throw new BadRequestException(
        'Có file vừa được dùng cho tài liệu khác. Vui lòng tải lại file và thử lại.',
      );
    }
  }

  /** Xoá file khỏi storage (best-effort, xem `StorageService.removeMany`) và row `UploadedFile`. */
  private async deleteStoredFiles(publicIds: (string | null)[]): Promise<void> {
    await this.storage.removeMany(publicIds);

    const ids = publicIds.filter((publicId): publicId is string =>
      Boolean(publicId),
    );

    if (ids.length > 0) {
      await this.prisma.uploadedFile.deleteMany({
        where: { publicId: { in: ids } },
      });
    }
  }

  /** Gom document đã select thành payload chi tiết. */
  private toDetail(
    document: Prisma.DocumentGetPayload<{
      select: typeof DOCUMENT_SUMMARY_SELECT;
    }>,
    options: { viewCountedToday: boolean; viewCount?: number },
  ): DocumentDetail {
    return {
      ...toDocumentSummary(document),
      viewCount: options.viewCount ?? document.viewCount,
      viewCountedToday: options.viewCountedToday,
    };
  }

  /** Truy vấn dùng chung cho danh sách công khai và hàng chờ duyệt. */
  private async listDocuments(
    query: ListDocumentsQueryDto,
    viewerId?: string,
  ): Promise<PaginatedDocuments> {
    const page = Math.max(1, Number(query.page) || DEFAULT_PAGE);
    const limit = Math.min(
      MAX_PAGE_SIZE,
      Math.max(1, Number(query.limit) || DEFAULT_PAGE_SIZE),
    );

    const where: Prisma.DocumentWhereInput = {};
    if (query.status) {
      where.status = query.status;
    }

    const keyword = query.keyword?.trim();
    if (keyword) {
      where.OR = [
        { title: { contains: keyword, mode: 'insensitive' } },
        { description: { contains: keyword, mode: 'insensitive' } },
        { author: { fullName: { contains: keyword, mode: 'insensitive' } } },
      ];
    }

    if (query.subjectIds?.length) {
      where.subjectId = { in: query.subjectIds };
    }

    if (query.authorIds?.length) {
      where.authorId = { in: query.authorIds };
    }

    if (query.ids?.length) {
      where.id = { in: query.ids };
    }

    if (query.fileTypes?.length) {
      where.files = {
        some: {
          OR: query.fileTypes.map((type) => ({
            name: { endsWith: `.${type}`, mode: 'insensitive' },
          })),
        },
      };
    }

    if (typeof query.minRating === 'number' && query.minRating > 0) {
      where.ratingAvg = { gte: query.minRating };
    }

    const orderBy = parseSort(query.sort);
    const skip = (page - 1) * limit;

    const [total, items] = await this.prisma.$transaction([
      this.prisma.document.count({ where }),
      this.prisma.document.findMany({
        where,
        orderBy,
        skip,
        take: limit,
        select: DOCUMENT_SUMMARY_SELECT,
      }),
    ], TRANSACTION_OPTIONS);

    const summaries = items.map(toDocumentSummary);

    // Đánh dấu tài liệu người xem đã báo lỗi để nút lá cờ tắt cả sau khi tải lại trang.
    if (viewerId && summaries.length > 0) {
      const reported = await this.prisma.documentReport.findMany({
        where: {
          reporterId: viewerId,
          documentId: { in: summaries.map((item) => item.id) },
        },
        select: { documentId: true },
      });
      const reportedIds = new Set(reported.map((report) => report.documentId));

      for (const summary of summaries) {
        summary.reportedByMe = reportedIds.has(summary.id);
      }
    }

    return {
      items: summaries,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }
}

/** Bỏ object quan hệ khung avatar, chỉ giữ `avatarFrameUrl` cho payload API. */
function toDocumentSummary(
  document: Prisma.DocumentGetPayload<{ select: typeof DOCUMENT_SUMMARY_SELECT }>,
): DocumentSummary {
  const { avatarFrame, ...author } = document.author;

  return {
    ...document,
    // Prisma trả enum sinh tự động, ép về enum dùng chung của API.
    status: document.status as DocumentStatus,
    author: { ...author, avatarFrameUrl: avatarFrame?.assetUrl ?? null },
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/** Whitelist field + hướng sắp xếp; thêm `id` để phân trang ổn định. */
function parseSort(sort?: string): Prisma.DocumentOrderByWithRelationInput[] {
  const [field, direction] = (sort ?? 'createdAt:desc').split(':');
  const safeField: SortableField = SORTABLE_FIELDS.includes(
    field as SortableField,
  )
    ? (field as SortableField)
    : 'createdAt';
  const safeDirection: Prisma.SortOrder = direction === 'asc' ? 'asc' : 'desc';

  return [{ [safeField]: safeDirection }, { id: 'asc' }];
}
