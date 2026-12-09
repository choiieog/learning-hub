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
  | { type: 'done'; messageId: string; citations: AiCitation[] }
  | { type: 'error'; message: string };
