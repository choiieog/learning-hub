import { PaginationMeta } from './api.model';
import { Subject } from './subject.model';

export type DocumentStatus = 'PENDING' | 'APPROVED';

export interface DocumentAuthor {
  id: string;
  fullName: string;
  avatarUrl?: string;
  avatarFrameUrl?: string;
  level: number;
}

export interface DocumentFile {
  url: string;
  publicId?: string;
  name: string;
  /** bytes */
  size: number;
  mimeType: string;
}

export interface DocumentSummary {
  id: string;
  title: string;
  description?: string;
  status: DocumentStatus;
  subject: Pick<Subject, 'id' | 'code' | 'name'>;
  author: DocumentAuthor;
  files: DocumentFile[];
  viewCount: number;
  ratingAvg: number;
  ratingCount: number;
  createdAt: string;
  publishedAt?: string;
  /** true khi tôi đã báo lỗi tài liệu này và admin chưa xử lý. */
  reportedByMe?: boolean;
}

/** Số lượt tải còn lại sau một lượt tải; `null` = không giới hạn. */
export interface DownloadQuota {
  remaining: number | null;
}

export interface DocumentDetail extends DocumentSummary {
  /** true khi lượt xem lần này được tính; false khi hôm nay đã tính rồi */
  viewCountedToday?: boolean;
}

/** Query cho danh sách tài liệu — mảng sẽ được gửi thành tham số lặp lại */
export interface DocumentListQuery {
  keyword?: string;
  subjectIds?: string[];
  authorIds?: string[];
  /** Lọc đúng danh sách id — trang thư viện dùng để mở đúng tài liệu từ card chat. */
  ids?: string[];
  fileTypes?: string[];
  minRating?: number;
  page?: number;
  limit?: number;
  /** createdAt:desc | viewCount:desc | ratingAvg:desc */
  sort?: string;
}

export interface CreateDocumentPayload {
  title: string;
  description?: string;
  subjectId: string;
  files: DocumentFile[];
}

/** Query cho danh sách "Đã chia sẻ" của người dùng */
export interface MyDocumentsQuery extends DocumentListQuery {
  status?: DocumentStatus;
}

/** Query cho hàng chờ duyệt của admin */
export interface ModerationQuery extends DocumentListQuery {
  status?: DocumentStatus;
}

/** Một lượt báo lỗi của sinh viên. */
export interface DocumentReportReason {
  id: string;
  reason: string;
  createdAt: string;
  reporter: {
    id: string;
    fullName: string;
    avatarUrl?: string | null;
    avatarFrameUrl?: string | null;
  };
}

/** Tài liệu bị báo lỗi, gộp mọi lượt báo của tài liệu đó. */
export interface ReportedDocument {
  document: DocumentSummary;
  reportCount: number;
  lastReportedAt: string;
  reports: DocumentReportReason[];
}

export interface PaginatedReports {
  items: ReportedDocument[];
  meta: PaginationMeta;
}
