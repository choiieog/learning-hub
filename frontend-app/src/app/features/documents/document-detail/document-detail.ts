import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DocumentDetail, DocumentFile, DocumentStatus } from '../../../core/models';
import { AuthService } from '../../../core/services/auth.service';
import { DocumentService } from '../../../core/services/document.service';
import { getApiErrorMessages } from '../../../core/utils/api-error.util';
import { DOCUMENT_STATUS_LABEL } from '../../../core/utils/document-status.util';
import { fileExtension, formatFileSize } from '../../../core/utils/format.util';
import { Avatar } from '../../../shared/components/avatar/avatar';
import { RatingSection } from '../../ratings/rating-section/rating-section';

/**
 * Chi tiết tài liệu.
 *
 * Mỗi lần mở trang gọi GET /documents/:id; backend tự ghi nhận lượt xem và
 * khử trùng theo (người xem, ngày) nên tải lại trang không làm tăng view.
 * Trang cũng báo khi lượt xem hôm nay đã được tính trước đó.
 */
@Component({
  selector: 'app-document-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DatePipe, RatingSection, Avatar],
  templateUrl: './document-detail.html',
  styleUrl: './document-detail.css',
})
export class DocumentDetailPage implements OnInit {
  private readonly documentsApi = inject(DocumentService);
  private readonly route = inject(ActivatedRoute);
  private readonly title = inject(Title);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly currentUser = inject(AuthService).currentUser;
  protected readonly item = signal<DocumentDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly errors = signal<string[]>([]);
  private readonly documentId = signal<string | null>(null);
  /** Bài mở từ "Đã chia sẻ": nút quay lại phải về đúng mục đó, không phải thư viện. */
  protected readonly fromMyDocuments = signal(false);

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.documentId.set(params.get('id'));
      this.load();
    });

    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => this.fromMyDocuments.set(params.get('from') === 'my-documents'));
  }

  protected retry(): void {
    this.load();
  }

  /** Các loại file có trong tài liệu, không trùng nhau (PDF, DOCX, PPTX…). */
  protected fileTypes(files: DocumentFile[]): string[] {
    return [...new Set(files.map((file) => fileExtension(file.name)))];
  }

  protected fileType(file: DocumentFile): string {
    return fileExtension(file.name);
  }

  protected fileSize(bytes: number): string {
    return formatFileSize(bytes);
  }

  /**
   * Query param cho trang đọc nội dung tệp — xem `DocumentViewerPage`. `doc` để breadcrumb quay lại
   * đây; `from` giữ nguyên mục cha ("Đã chia sẻ" khi mở bài của chính mình từ đó).
   */
  protected viewerParams(file: DocumentFile): Record<string, string> {
    const id = this.documentId();
    const from = this.route.snapshot.queryParamMap.get('from');
    // Tác giả mở từ đâu (kể cả thư viện) thì trang đọc cũng phải biết đây là bài của mình.
    const own = this.item()?.author.id === this.currentUser()?.id;

    return {
      src: file.url,
      name: file.name,
      ...(id ? { doc: id } : {}),
      ...(from === 'my-documents' ? { from } : {}),
      ...(own ? { own: '1' } : {}),
    };
  }

  protected statusLabel(status: DocumentStatus): string {
    return DOCUMENT_STATUS_LABEL[status];
  }

  protected ratingLabel(value: number): string {
    return value.toFixed(1);
  }

  private load(): void {
    const id = this.documentId();
    if (!id) {
      this.loading.set(false);
      this.errors.set(['Đường dẫn tài liệu không hợp lệ']);
      return;
    }

    this.loading.set(true);
    this.errors.set([]);

    this.documentsApi
      .findById(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (document) => {
          this.item.set(document);
          this.loading.set(false);
          this.title.setTitle(`${document.title} · Learning Hub`);
        },
        error: (error: unknown) => {
          this.item.set(null);
          this.errors.set(getApiErrorMessages(error));
          this.loading.set(false);
        },
      });
  }
}