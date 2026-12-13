/**
 * Trạng thái nút lá cờ của card báo lỗi — backend quyết định, frontend chỉ đổi lời nhắc:
 * `new` chưa báo, `reported` đã báo rồi, `own` là bài của chính người hỏi.
 */
export type ReportCardState = 'new' | 'reported' | 'own';

/** Một tài liệu tìm được theo ngữ nghĩa (GET /api/ai/search). */
export interface AiSearchHit {
  documentId: string;
  title: string;
  subject: { id: string; code: string; name: string };
  score: number;
  snippet: string;
  /** `PENDING` chỉ admin nhận được (khi kiểm duyệt). */
  documentStatus: 'PENDING' | 'APPROVED';
}

/** Tài liệu được trích dẫn trong câu trả lời (event `done` của chat). */
export interface AiCitation {
  documentId: string;
  title: string;
  subject: { id: string; code: string; name: string };
  score: number;
  documentStatus: 'PENDING' | 'APPROVED';
}

/** Card tài liệu hiển thị dưới câu trả lời — dựng từ citation khi stream hoặc từ lịch sử. */
export interface AiCitationCard {
  id: string;
  title: string;
  subjectName: string;
  ratingAvg?: number;
  status?: 'PENDING' | 'APPROVED';
}

export interface AiSearchResult {
  query: string;
  items: AiSearchHit[];
}

export interface AiHistoryMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  documentIds: string[];
  createdAt: string;
  /** Backend nhận diện card dẫn tới đâu — frontend chỉ dùng lại, không đoán lại. */
  intent?: 'report' | 'admin-report';
  /** Lý do ngắn backend đã nhận ra (vd. "Thiếu trang"): form báo lỗi của card điền sẵn. */
  reportReason?: string;
  /** Câu hỏi là lượt báo gần nhất: chỉ hiện một card. */
  reportLatest?: boolean;
  /** Trạng thái nút lá cờ của card (chưa báo / đã báo / bài của chính mình). */
  reportState?: ReportCardState;
  documents: {
    id: string;
    title: string;
    subjectName: string;
    ratingAvg: number;
    status: 'PENDING' | 'APPROVED';
  }[];
}

/** Kết quả AI kiểm tra tài liệu cho admin (POST /api/admin/documents/:id/review). */
export interface AiDocumentReview {
  summary: string;
  descriptionMismatch: string[];
  missingFields: string[];
  subjectSuggestion: string | null;
  riskFlags: string[];
  duplicateCandidates: { documentId: string; title: string; score: number }[];
  chunksAnalyzed: number;
  model: string;
  generatedAt: string;
}

/** Event SSE do backend phát. */
export type AiChatEvent =
  | { type: 'delta'; text: string }
  | {
      type: 'done';
      messageId: string;
      citations: AiCitation[];
      /**
       * `report`: sinh viên báo lỗi tài liệu — card mở trang thư viện.
       * `admin-report`: admin hỏi về báo lỗi — card mở đúng thẻ ở trang Tài liệu bị báo lỗi.
       */
      intent?: 'report' | 'admin-report';
      /** Sinh viên đã nêu lý do lỗi trong chat: form báo lỗi điền sẵn câu này. */
      reportReason?: string;
      /** Trạng thái nút lá cờ của card: chưa báo / đã báo / bài của chính mình. */
      reportState?: ReportCardState;
    }
  | { type: 'error'; message: string };