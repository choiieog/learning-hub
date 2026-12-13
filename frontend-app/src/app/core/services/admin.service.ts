import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { API_BASE_URL } from '../constants/api.constants';
import {
  AdminOverview,
  AiDocumentReview,
  AdminSubjectSummary,
  AdminUserDetail,
  AdminUserSummary,
  AdminUsersQuery,
  ApiResponse,
  AppNotification,
  BroadcastNotificationPayload,
  CreateSubjectPayload,
  DocumentDetail,
  DocumentSummary,
  ModerationQuery,
  Paginated,
  PaginatedReports,
  SystemSettings,
} from '../models';
import { toHttpParams } from '../utils/http-params.util';

/** Toàn bộ API của dashboard admin (prefix /api/admin). */
@Injectable({ providedIn: 'root' })
export class AdminService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_BASE_URL}/admin`;

  overview(): Observable<AdminOverview> {
    return this.http
      .get<ApiResponse<AdminOverview>>(`${this.baseUrl}/dashboard/overview`)
      .pipe(map((res) => res.data));
  }

  // --- Phê duyệt bài viết ---

  documents(query: ModerationQuery = {}): Observable<Paginated<DocumentSummary>> {
    return this.http
      .get<ApiResponse<Paginated<DocumentSummary>>>(`${this.baseUrl}/documents`, {
        params: toHttpParams(query),
      })
      .pipe(map((res) => res.data));
  }

  approveDocument(id: string): Observable<DocumentDetail> {
    return this.http
      .patch<ApiResponse<DocumentDetail>>(`${this.baseUrl}/documents/${id}/approve`, {})
      .pipe(map((res) => res.data));
  }

  /** Từ chối = xoá hẳn tài liệu; backend chỉ trả về id của bài đã xoá. */
  rejectDocument(id: string, reason: string): Observable<{ id: string }> {
    return this.http
      .patch<ApiResponse<{ id: string }>>(`${this.baseUrl}/documents/${id}/reject`, { reason })
      .pipe(map((res) => res.data));
  }

  /** Nhờ AI đọc tài liệu và trả checklist (chỉ chạy khi admin bấm). */
  reviewDocument(id: string): Observable<AiDocumentReview> {
    return this.http
      .post<ApiResponse<AiDocumentReview>>(`${this.baseUrl}/documents/${id}/review`, {})
      .pipe(map((res) => res.data));
  }

  removeDocument(id: string, reason: string): Observable<void> {
  return this.http.delete<void>(`${this.baseUrl}/documents/${id}`, { body: { reason } });
  }

  // --- Tài liệu bị báo lỗi ---

  /** Tài liệu bị sinh viên báo lỗi, gộp theo tài liệu, mới nhất trước. */
  reports(page = 1, limit = 8, documentId?: string): Observable<PaginatedReports> {
    return this.http
      .get<ApiResponse<PaginatedReports>>(`${this.baseUrl}/reports`, {
        params: toHttpParams({ page, limit, documentId }),
      })
      .pipe(map((res) => res.data));
  }

  /** Bỏ qua mọi báo lỗi của một tài liệu (tài liệu vẫn giữ nguyên). */
  dismissDocumentReports(documentId: string): Observable<{ deleted: number }> {
    return this.http
      .delete<ApiResponse<{ deleted: number }>>(`${this.baseUrl}/reports/${documentId}`)
      .pipe(map((res) => res.data));
  }

  // --- Danh mục môn học ---

  subjects(): Observable<AdminSubjectSummary[]> {
    return this.http
      .get<ApiResponse<AdminSubjectSummary[]>>(`${this.baseUrl}/subjects`)
      .pipe(map((res) => res.data));
  }

  createSubject(payload: CreateSubjectPayload): Observable<AdminSubjectSummary> {
    return this.http
      .post<ApiResponse<AdminSubjectSummary>>(`${this.baseUrl}/subjects`, payload)
      .pipe(map((res) => res.data));
  }

  removeSubject(id: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/subjects/${id}`);
  }

  // --- Quản lý tài khoản ---

  users(query: AdminUsersQuery = {}): Observable<Paginated<AdminUserSummary>> {
    return this.http
      .get<ApiResponse<Paginated<AdminUserSummary>>>(`${this.baseUrl}/users`, {
        params: toHttpParams(query),
      })
      .pipe(map((res) => res.data));
  }

  /** Chi tiết tài khoản + lịch sử cảnh báo. */
  user(id: string): Observable<AdminUserDetail> {
    return this.http
      .get<ApiResponse<AdminUserDetail>>(`${this.baseUrl}/users/${id}`)
      .pipe(map((res) => res.data));
  }

  /** Gửi cảnh báo; backend trả lại chi tiết mới (warningCount, status, lịch sử). */
  warnUser(id: string, reason: string): Observable<AdminUserDetail> {
    return this.http
      .post<ApiResponse<AdminUserDetail>>(`${this.baseUrl}/users/${id}/warnings`, { reason })
      .pipe(map((res) => res.data));
  }

  // --- Thông báo hàng loạt ---

  /** Gửi một thông báo chung (userId = null) tới mọi sinh viên. */
  broadcastNotification(payload: BroadcastNotificationPayload): Observable<AppNotification> {
    return this.http
      .post<ApiResponse<AppNotification>>(`${this.baseUrl}/notifications/broadcast`, payload)
      .pipe(map((res) => res.data));
  }

  /** Thông báo chung đã gửi, mới nhất trước — phân trang để danh sách thu hồi gọn. */
  broadcastNotifications(page = 1, limit = 5): Observable<Paginated<AppNotification>> {
    return this.http
      .get<ApiResponse<Paginated<AppNotification>>>(`${this.baseUrl}/notifications`, {
        params: toHttpParams({ page, limit }),
      })
      .pipe(map((res) => res.data));
  }

  /** Thu hồi thông báo chung khỏi chuông của mọi người. */
  removeBroadcastNotification(id: string): Observable<{ id: string }> {
    return this.http
      .delete<ApiResponse<{ id: string }>>(`${this.baseUrl}/notifications/${id}`)
      .pipe(map((res) => res.data));
  }

  // --- Cấu hình hệ thống ---

  settings(): Observable<SystemSettings> {
    return this.http
      .get<ApiResponse<SystemSettings>>(`${this.baseUrl}/settings`)
      .pipe(map((res) => res.data));
  }

  /** `documentDailyLimit = 0` nghĩa là không giới hạn. */
  updateSettings(payload: { uploadsEnabled: boolean }): Observable<SystemSettings> {
    return this.http
      .patch<ApiResponse<SystemSettings>>(`${this.baseUrl}/settings`, payload)
      .pipe(map((res) => res.data));
  }
}
