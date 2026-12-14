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

/**
 * Một môn học đang có trong hệ thống, dựng bởi `AiChatService.loadSubjects()`.
 * Dùng cho câu hỏi "hiện có những môn nào": tìm theo ngữ nghĩa không trả lời được vì
 * tên môn không nằm trong nội dung tài liệu.
 */
export interface AiSubjectSummary {
  code: string;
  name: string;
  /** Số tài liệu đã duyệt của môn (admin đếm cả PENDING). */
  documentCount: number;
}

/** Một lượt trong lịch sử chat trả về cho frontend. */
export interface AiHistoryMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  documentIds: string[];
  createdAt: Date;
  /**
   * Card của tin này dẫn tới đâu — backend nhận diện từ câu hỏi trước đó (`historyReportCard`).
   * Frontend chỉ dùng lại, không đoán lại bằng regex riêng.
   */
  intent?: 'report' | 'admin-report';
  /** Lý do ngắn đã nhận ra từ câu hỏi, để điền sẵn vào form báo lỗi của card. */
  reportReason?: string;
  /** Câu hỏi là lượt báo gần nhất: chỉ hiện một card. */
  reportLatest?: boolean;
  /** Trạng thái nút lá cờ của card (chưa báo / đã báo / bài của chính mình). */
  reportState?: 'new' | 'reported' | 'own';
  /** Tài liệu đã trích dẫn, kèm đủ dữ liệu để dựng card link `/documents/:id`. */
  documents: {
    id: string;
    title: string;
    subjectName: string;
    ratingAvg: number;
    status: 'PENDING' | 'APPROVED';
  }[];
}

/**
 * Dữ liệu cá nhân của **chính người đang hỏi**, dựng bởi `StudentProfileService`.
 * Mọi trường đều đã ở dạng hiển thị (ngày `dd/mm/yyyy`, chuỗi đã cắt ngắn) để prompt chỉ
 * việc ghép chữ, và để test prompt không cần DB hay đồng hồ.
 */
export interface AiStudentProfile {
  fullName: string;
  level: number;
  exp: number;
  /** EXP đã có trong cấp hiện tại / EXP cần cho cấp đó. */
  levelExp: number;
  levelStep: number;
  remaining: number;
  /** Số lượt tải còn lại; `null` = cấp 10 trở lên nên không giới hạn. */
  downloadCredits: number | null;
  warningCount: number;
  /** Tài khoản đang bị khoá (đủ cảnh báo) — chỉ đọc cờ, không đoán từ số cảnh báo. */
  accountLocked: boolean;
  warnings: { reason: string; at: string }[];
  /** Hạng trên bảng xếp hạng sinh viên; `null` khi bảng chưa có ai. */
  rank: number | null;
  totalStudents: number;
  topStudents: { rank: number; fullName: string; exp: number }[];
  documents: {
    total: number;
    approved: number;
    pending: number;
    recent: {
      title: string;
      status: 'PENDING' | 'APPROVED';
      viewCount: number;
      at: string;
    }[];
  };
  notifications: {
    unread: number;
    recent: {
      type: string;
      label: string;
      title: string;
      message: string;
      unread: boolean;
      at: string;
    }[];
  };
}

/** Số bài gửi trong các khung thời gian cố định, đủ cho câu hỏi thường gặp của admin. */
export interface AiSubmissionCounts {
  today: number;
  last7Days: number;
  last14Days: number;
  last30Days: number;
  /** Từ ngày 1 của tháng hiện tại (giờ VN) đến hôm nay. */
  thisMonth: number;
}

/**
 * Số liệu toàn hệ thống cho admin, dựng bởi `AdminOverviewService` (khối `<admin>`).
 *
 * Chỉ admin nhận khối này. Dữ liệu là ảnh chụp tại thời điểm hỏi, đã ở dạng hiển thị
 * (ngày `dd/mm/yyyy`) để prompt chỉ việc ghép chữ.
 */
export interface AiAdminOverview {
  /** Thời điểm dựng số liệu, `dd/mm/yyyy HH:mm` giờ Việt Nam. */
  generatedAt: string;
  students: { total: number; warned: number; banned: number };
  documents: { total: number; approved: number; pending: number };
  submissions: AiSubmissionCounts & {
    /** `dd/mm` đầu tháng hiện tại, để model không đoán "tháng này" từ đâu. */
    thisMonthFrom: string;
    /** 30 ngày gần nhất, cũ → mới; ngày không có bài vẫn có dòng với `count: 0`. */
    byDay: { at: string; count: number }[];
  };
  pending: {
    /** Tổng số bài đang chờ duyệt (có thể nhiều hơn số bài liệt kê). */
    total: number;
    items: {
      title: string;
      author: string;
      email: string;
      subject: string;
      at: string;
      description: string;
      /** Mô tả ngắn các tệp: tên, loại, dung lượng. */
      files: string;
      /** Đoạn đầu nội dung trích từ file; rỗng khi không trích được chữ. */
      excerpt: string;
    }[];
  };
  studentsList: {
    fullName: string;
    email: string;
    /** Nhãn trạng thái tài khoản: hoạt động / bị cảnh báo / bị khoá. */
    status: string;
    total: number;
    approved: number;
    pending: number;
    warningCount: number;
    exp: number;
    /** Số bài gửi theo các khung thời gian, đủ để trả lời "2 ngày qua", "tháng này". */
    submitted: AiSubmissionCounts;
    /**
     * Các ngày có bài trong 30 ngày gần nhất, mới → cũ, tối đa 8 ngày.
     * Dùng cho khoảng tuỳ ý (vd. "từ 20/11 đến 25/11").
     */
    days: { at: string; count: number }[];
    /** Số ngày có bài không nằm trong `days` vì danh sách bị cắt. */
    daysHidden: number;
    /** Tối đa 2 bài gần nhất (có thể cũ hơn 7 ngày). */
    recent: { title: string; status: 'PENDING' | 'APPROVED'; at: string }[];
  }[];
  /** Số sinh viên không nằm trong `studentsList` (danh sách bị rút gọn). */
  studentsListMore: number;
  /** Tài liệu đang bị sinh viên báo lỗi (chưa xử lý) — trang **Tài liệu bị báo lỗi**. */
  reports: {
    /** Số tài liệu đang bị báo. */
    documents: number;
    /** Tổng số lượt báo của các tài liệu đó. */
    total: number;
    items: {
      title: string;
      subject: string;
      reportCount: number;
      /** `dd/mm/yyyy HH:mm` — lượt báo gần nhất. */
      lastReportedAt: string;
      /** Lý do mới nhất, cũ → mới, tối đa vài dòng. */
      reasons: { reporter: string; at: string; reason: string }[];
    }[];
  };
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
   * Đang hỏi về báo lỗi tài liệu:
   * - `user`: sinh viên báo một tài liệu bị lỗi ⇒ card mở trang thư viện để bấm lá cờ;
   * - `admin`: admin hỏi số liệu/tài liệu bị báo ⇒ card mở đúng thẻ ở trang Tài liệu bị báo lỗi.
   */
  report?: 'user' | 'admin';
  /** Lý do sinh viên đã nêu trong chat, để điền sẵn vào form báo lỗi của card. */
  reportReason?: string | null;
  /**
   * Câu trả lời do backend viết sẵn (luồng báo lỗi của sinh viên, từ chối số liệu báo lỗi).
   * Có giá trị này thì controller gửi thẳng, không gọi model.
   */
  fixedAnswer?: string;
  /**
   * Bot vừa gợi ý đúng một tài liệu gần giống và chờ người hỏi xác nhận ("đúng"): lưu id lại
   * (không hiện card) để lượt sau biết đang nói về tài liệu nào.
   */
  confirmDocumentId?: string;
  /**
   * Trạng thái nút lá cờ của tài liệu trên card:
   * - `new`: chưa báo — bấm lá cờ để gửi;
   * - `reported`: chính người hỏi đã báo rồi — nút đã tắt;
   * - `own`: bài của chính người hỏi — không có nút, phải xoá và đăng lại.
   */
  reportState?: 'new' | 'reported' | 'own';
}
