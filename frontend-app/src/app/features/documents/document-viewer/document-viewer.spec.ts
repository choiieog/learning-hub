import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import { DocumentViewerPage } from './document-viewer';

const { renderAsyncMock, pdfLoadMock, pdfDestroyMock, pptxPreviewMock, pptxInitMock } = vi.hoisted(() => {
  const preview = vi.fn<(buffer: ArrayBuffer) => Promise<void>>();

  return {
    renderAsyncMock: vi.fn<(buffer: ArrayBuffer, container: HTMLElement) => Promise<void>>(),
    pdfLoadMock: vi.fn<(buffer: ArrayBuffer) => Promise<number>>(),
    pdfDestroyMock: vi.fn(),
    pptxPreviewMock: preview,
    pptxInitMock: vi.fn(() => ({ preview })),
  };
});

vi.mock('docx-preview', () => ({
  renderAsync: renderAsyncMock,
}));

vi.mock('pptx-preview', () => ({
  init: pptxInitMock,
}));

// pdf.js cần canvas/worker thật nên mock cả lớp vẽ; logic của nó chỉ tương tác qua các hàm này.
vi.mock('./engine/pdf-pages', () => ({
  PdfPages: class {
    load = pdfLoadMock;
    fitZoom = () => 1;
    setZoom = vi.fn();
    goTo = vi.fn();
    destroy = pdfDestroyMock;
  },
}));

const DOCX_URL = '/api/files/tai-lieu.docx';
const PDF_URL = '/api/files/tai-lieu.pdf';
const PPTX_URL = '/api/files/bai-giang.pptx';
const PPT_URL = '/api/files/bai-giang.ppt';
const ROLE_CASES = [
  { role: 'ADMIN', isAdmin: true, href: '/admin/documents', label: '← Về hàng chờ duyệt' },
  { role: 'USER', isAdmin: false, href: '/documents', label: '← Về danh sách' },
];

const createObjectURLMock = vi.fn<(blob: Blob) => string>(() => 'blob:mock-file');

function setupViewer(isAdmin: boolean, src = DOCX_URL, name = 'tai-lieu.docx') {
  TestBed.configureTestingModule({
    imports: [DocumentViewerPage],
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      {
        provide: ActivatedRoute,
        useValue: { queryParamMap: of(convertToParamMap({ src, name })) },
      },
      { provide: AuthService, useValue: { isAdmin: signal(isAdmin) } },
    ],
  });

  const fixture = TestBed.createComponent(DocumentViewerPage);
  fixture.detectChanges();

  return { fixture, http: TestBed.inject(HttpTestingController) };
}

function flushFile(http: HttpTestingController, url: string): void {
  http.expectOne(url).flush(new ArrayBuffer(8));
}

describe('DocumentViewerPage', () => {
  beforeAll(() => {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectURLMock,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    });
  });

  beforeEach(() => {
    renderAsyncMock.mockReset();
    pdfLoadMock.mockReset().mockResolvedValue(3);
    pdfDestroyMock.mockReset();
    pptxPreviewMock.mockReset().mockResolvedValue(undefined);
    createObjectURLMock.mockClear();
  });

  it('leaves the loading state once a DOCX buffer arrives and renders it', async () => {
    let finishRender!: () => void;
    renderAsyncMock.mockReturnValue(
      new Promise<void>((resolve) => {
        finishRender = resolve;
      }),
    );

    const { fixture, http } = setupViewer(false);
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Đang tải tệp…');

    flushFile(http, DOCX_URL);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(element.textContent).not.toContain('Đang tải tệp…');
    expect(renderAsyncMock).toHaveBeenCalledTimes(1);

    const [, host] = renderAsyncMock.mock.calls[0];
    expect(element.contains(host)).toBe(true);

    finishRender();
    await Promise.resolve();
  });

  it.each(ROLE_CASES)('renders a PDF for $role and links back to $href', async ({ isAdmin, href, label }) => {
    const { fixture, http } = setupViewer(isAdmin, PDF_URL, 'tai-lieu.pdf');
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Đang tải tệp…');

    flushFile(http, PDF_URL);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(element.textContent).not.toContain('Đang tải tệp…');

    const blob = createObjectURLMock.mock.calls[0][0];
    expect(blob.type).toBe('application/pdf');

    expect(pdfLoadMock).toHaveBeenCalledTimes(1);
    expect(element.querySelector('.viewer-page-total')?.textContent).toBe('3');
    expect(element.querySelector('iframe')).toBeNull();

    const backLink = element.querySelector('a') as HTMLAnchorElement;
    expect(backLink.getAttribute('href')).toBe(href);
    expect(backLink.textContent?.trim()).toBe(label);
  });

  it('renders a PPTX with pptx-preview and keeps the download link', async () => {
    const { fixture, http } = setupViewer(false, PPTX_URL, 'bai-giang.pptx');
    const element = fixture.nativeElement as HTMLElement;

    flushFile(http, PPTX_URL);
    fixture.detectChanges();
    await fixture.whenStable();

    await vi.waitFor(() => expect(pptxPreviewMock).toHaveBeenCalledTimes(1));
    expect(pptxInitMock).toHaveBeenCalledTimes(1);

    const blob = createObjectURLMock.mock.calls[0][0];
    expect(blob.type).toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation');
    expect(element.textContent).toContain('Tải xuống');
  });

  it('builds a page list and pager for a multi-page DOCX', async () => {
    renderAsyncMock.mockImplementation(async (_buffer, container) => {
      container.innerHTML = '<section class="docx"></section><section class="docx"></section>';
    });

    const { fixture, http } = setupViewer(false);
    const element = fixture.nativeElement as HTMLElement;

    flushFile(http, DOCX_URL);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(element.querySelector('.viewer-page-total')?.textContent).toBe('2');
    expect(element.querySelectorAll('.pdf-thumb')).toHaveLength(2);
  });

  it('splits a single tall DOCX section into estimated pages by paper height', async () => {
    renderAsyncMock.mockImplementation(async (_buffer, container) => {
      container.innerHTML = '<section class="docx" style="min-height: 1000px"></section>';
    });

    // jsdom không có layout nên giả lập một trang rộng 800px nhưng cao 3000px (khoảng 3 trang).
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 800 });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 3000 });

    try {
      const { fixture, http } = setupViewer(false);
      const element = fixture.nativeElement as HTMLElement;

      flushFile(http, DOCX_URL);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(element.querySelector('.viewer-page-total')?.textContent).toBe('3');
      expect(element.querySelectorAll('.pdf-thumb')).toHaveLength(3);
    } finally {
      if (width) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', width);
      if (height) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', height);
    }
  });

  it('builds a slide list for a PPTX and unlocks the fixed height of the library wrapper', async () => {
    pptxPreviewMock.mockImplementation(async () => {
      const host = document.querySelector('.pptx-host') as HTMLElement;
      host.innerHTML =
        '<div class="pptx-preview-wrapper" style="height: 540px; overflow-y: auto">' +
        '<div class="pptx-preview-slide-wrapper"></div><div class="pptx-preview-slide-wrapper"></div></div>';
    });

    const { fixture, http } = setupViewer(false, PPTX_URL, 'bai-giang.pptx');
    const element = fixture.nativeElement as HTMLElement;

    flushFile(http, PPTX_URL);
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() => expect(pptxPreviewMock).toHaveBeenCalled());
    await Promise.resolve();
    fixture.detectChanges();

    const wrapper = element.querySelector('.pptx-preview-wrapper') as HTMLElement;
    expect(wrapper.style.height).toBe('auto');
    expect(wrapper.style.overflow).toBe('visible');
    expect(element.querySelector('.viewer-page-total')?.textContent).toBe('2');
    expect(element.querySelectorAll('.pdf-thumb')).toHaveLength(2);
  });

  it('shows an error instead of the viewer when a PDF cannot be rendered', async () => {
    pdfLoadMock.mockRejectedValue(new Error('hỏng'));

    const { fixture, http } = setupViewer(false, PDF_URL, 'tai-lieu.pdf');
    const element = fixture.nativeElement as HTMLElement;

    flushFile(http, PDF_URL);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(element.textContent).toContain('Không dựng được bản xem trước tệp này');
    expect(element.querySelector('.viewer-shell')).toBeNull();
  });

  it('offers only a download for legacy formats such as .ppt', async () => {
    const { fixture, http } = setupViewer(false, PPT_URL, 'bai-giang.ppt');
    const element = fixture.nativeElement as HTMLElement;

    flushFile(http, PPT_URL);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(element.textContent).toContain('Chưa đọc trực tiếp được PPT');
    expect(element.textContent).toContain('Tải xuống');
    expect(element.querySelector('.viewer-shell')).toBeNull();
    expect(pptxInitMock).not.toHaveBeenCalled();
  });
});
