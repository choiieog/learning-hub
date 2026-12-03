/** Kiểu dữ liệu dùng chung giữa search, chat và controller của trợ lý AI. */

/** Một tài liệu khớp câu hỏi (đã dedupe theo document, không phải theo chunk). */
export interface AiSearchHit {
  documentId: string;
  title: string;
  subject: { id: string; code: string; name: string };
  /** Độ tương đồng cosine 0..1 (1 = trùng khít). */
  score: number;
  /**
   * Trạng thái tài liệu tại thời điểm tìm. Sinh viên chỉ nhận `APPROVED`; admin nhận
   * cả `PENDING` nên frontend cần biết để mở đúng trang (duyệt bài thay vì trang công khai).
   */
  documentStatus: 'PENDING' | 'APPROVED';
  /** Đoạn văn gần nhất để hiển thị trên card trích dẫn, đã cắt ngắn (~240 ký tự). */
  snippet: string;
  /**
   * Nội dung đầy đủ (đã cắt ~2.000 ký tự) đưa vào prompt. Không dùng `snippet` cho
   * model: snippet 240 ký tự làm model trả lời thiếu (vd. tài liệu 4 chương chỉ thấy 3).
   */
  context: string;
}

/** Một lượt trong lịch sử chat trả về cho frontend. */
export interface AiHistoryMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  documentIds: string[];
  createdAt: Date;
  /** Tài liệu đã trích dẫn, kèm đủ dữ liệu để dựng card link `/documents/:id`. */
  documents: {
    id: string;
    title: string;
    subjectName: string;
    ratingAvg: number;
    status: 'PENDING' | 'APPROVED';
  }[];
}

/** Phần nội dung gửi cho model — tách khỏi `AiSearchHit` để prompt test được không cần DB. */
export interface ChatTurn {
  role: 'user' | 'model';
  parts: { text: string }[];
}

/** Kết quả chuẩn bị trước khi stream (đã kiểm tra hạn mức + truy hồi tài liệu). */
export interface PreparedChat {
  systemInstruction: string;
  contents: ChatTurn[];
  citations: AiSearchHit[];
  /**
   * Có sẵn khi không tìm thấy tài liệu nào: trả luôn câu này, không gọi model
   * để tiết kiệm hạn mức (và để câu trả lời "không có trong kho" luôn nhất quán).
   */
  fallbackAnswer?: string;
}
