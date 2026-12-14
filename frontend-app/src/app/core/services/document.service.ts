import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { API_BASE_URL } from '../constants/api.constants';
import {
  ApiResponse,
  CreateDocumentPayload,
  DocumentDetail,
  DocumentListQuery,
  DocumentSummary,
  DownloadQuota,
  MyDocumentsQuery,
  Paginated,
} from '../models';
import { toHttpParams } from '../utils/http-params.util';

@Injectable({ providedIn: 'root' })
export class DocumentService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_BASE_URL}/documents`;

  /** Danh sách tài liệu đã duyệt + tìm kiếm/lọc nhiều lựa chọn. */
  list(query: DocumentListQuery = {}): Observable<Paginated<DocumentSummary>> {
    return this.http
      .get<ApiResponse<Paginated<DocumentSummary>>>(this.baseUrl, {
        params: toHttpParams(query),
      })
      .pipe(map((res) => res.data));
  }

  /** Chi tiết tài liệu — mỗi lần gọi backend ghi nhận 1 lượt xem. */
  findById(id: string): Observable<DocumentDetail> {
    return this.http
      .get<ApiResponse<DocumentDetail>>(`${this.baseUrl}/${id}`)
      .pipe(map((res) => res.data));
  }

  /** Tài liệu tôi đã chia sẻ (mọi trạng thái duyệt). */
  findMine(query: MyDocumentsQuery = {}): Observable<Paginated<DocumentSummary>> {
    return this.http
      .get<ApiResponse<Paginated<DocumentSummary>>>(`${this.baseUrl}/mine`, {
        params: toHttpParams(query),
      })
      .pipe(map((res) => res.data));
  }

  create(payload: CreateDocumentPayload): Observable<DocumentDetail> {
    return this.http
      .post<ApiResponse<DocumentDetail>>(this.baseUrl, payload)
      .pipe(map((res) => res.data));
  }

  /** Báo lỗi tài liệu (file hỏng, nội dung sai...); mỗi người báo một lần. */
  report(id: string, reason: string): Observable<{ id: string }> {
    return this.http
      .post<ApiResponse<{ id: string }>>(`${this.baseUrl}/${id}/reports`, { reason })
      .pipe(map((res) => res.data));
  }

  /**
   * Ghi nhận một lượt tải và trả số lượt còn lại. Hết lượt thì backend trả 403 kèm code
   * `NO_DOWNLOAD_CREDITS` để trang xem tệp mở popup hướng dẫn đăng tài liệu.
   */
  requestDownload(id: string): Observable<DownloadQuota> {
    return this.http
      .post<ApiResponse<DownloadQuota>>(`${this.baseUrl}/${id}/download`, {})
      .pipe(map((res) => res.data));
  }

  remove(id: string): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/${id}`);
  }
}
