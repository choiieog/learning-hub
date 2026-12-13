import { chatText, normalizeText } from './ai-intent';

/**
 * Luồng "sinh viên báo lỗi tài liệu qua chat": chọn đúng tài liệu, chọn lý do ngắn và dựng
 * câu trả lời. Toàn bộ là hàm thuần (không DB, không model) để test được và để câu trả lời
 * ổn định: cùng một câu báo lỗi luôn cho cùng một câu trả lời + cùng một card.
 */

/** Tài liệu ứng viên: bài đã duyệt + bài của chính người hỏi (kể cả đang chờ duyệt). */
export interface ReportCandidate {
  id: string;
  title: string;
  status: 'PENDING' | 'APPROVED';
  authorId: string;
  subject: { id: string; code: string; name: string };
}

export type ReportResolution =
  /** Tìm đúng một tài liệu theo tên. */
  | { kind: 'match'; doc: ReportCandidate }
  /** Không có tài liệu trùng tên, nhưng có vài tài liệu gần giống (chỉ gợi ý bằng chữ). */
  | { kind: 'similar'; docs: ReportCandidate[] }
  | { kind: 'none' };

/** Hậu tố số/số La Mã: "sơ cấp 1", "phần II" là tài liệu khác với "sơ cấp". */
function isSuffixToken(token: string | undefined): token is string {
  return token !== undefined && /^(\d+|[ivx]+)$/.test(token);
}

/** Đoạn liền nhau dài nhất của `title` nằm trong `question`. */
function longestRun(
  question: string[],
  title: string[],
): { length: number; qEnd: number; tEnd: number } {
  let best = { length: 0, qEnd: 0, tEnd: 0 };

  for (let q = 0; q < question.length; q += 1) {
    for (let t = 0; t < title.length; t += 1) {
      let length = 0;

      while (
        q + length < question.length &&
        t + length < title.length &&
        question[q + length] === title[t + length]
      ) {
        length += 1;
      }

      if (length > best.length) {
        best = { length, qEnd: q + length, tEnd: t + length };
      }
    }
  }

  return best;
}

/**
 * Tìm tài liệu người hỏi nêu tên.
 *
 * - Khớp đúng nghĩa là **cả tiêu đề** nằm liền nhau trong câu hỏi; ưu tiên tiêu đề dài nhất.
 * - "Mẫu câu giao tiếp sơ cấp 1" không khớp tài liệu "Mẫu câu giao tiếp sơ cấp": số/số La Mã
 *   đứng ngay sau tên mà tiêu đề không có là tài liệu khác.
 * - Chỉ gõ một đoạn đầu của tiêu đề dài (≥ 3 từ, ≥ 60%) vẫn nhận nếu chỉ có đúng một tài liệu hợp.
 * - Còn lại: nếu có tài liệu gần giống thì trả `similar` để bot gợi ý, tuyệt đối không tự chọn.
 */
export function resolveReportDocument(
  question: string,
  docs: ReportCandidate[],
  userId: string,
): ReportResolution {
  const asked = chatText(question).split(' ').filter(Boolean);
  const exact: { doc: ReportCandidate; size: number }[] = [];
  const partial: { doc: ReportCandidate; size: number }[] = [];
  const similar: { doc: ReportCandidate; matched: number }[] = [];

  for (const doc of docs) {
    const title = normalizeText(doc.title).split(' ').filter(Boolean);

    if (title.length === 0) {
      continue;
    }

    const run = longestRun(asked, title);
    const askedNext = asked[run.qEnd];
    const titleNext = title[run.tEnd];
    const suffixClash = isSuffixToken(askedNext) && askedNext !== titleNext;

    if (run.length === title.length && !suffixClash) {
      exact.push({ doc, size: title.length });
    } else if (
      run.length >= 3 &&
      run.length < title.length &&
      run.length / title.length >= 0.6 &&
      !suffixClash
    ) {
      partial.push({ doc, size: run.length });
    }

    const matched = title.filter((word) => asked.includes(word)).length;

    if (matched >= 2 && matched / title.length >= 0.6) {
      similar.push({ doc, matched });
    }
  }

  if (exact.length > 0) {
    const longest = Math.max(...exact.map((entry) => entry.size));
    const top = exact.filter((entry) => entry.size === longest);

    // Trùng tên: ưu tiên bài chưa phải của mình (báo lỗi được), rồi bài đã duyệt.
    top.sort(
      (left, right) =>
        Number(left.doc.authorId === userId) -
          Number(right.doc.authorId === userId) ||
        Number(right.doc.status === 'APPROVED') -
          Number(left.doc.status === 'APPROVED'),
    );

    return { kind: 'match', doc: top[0].doc };
  }

  if (partial.length > 0) {
    const longest = Math.max(...partial.map((entry) => entry.size));
    const top = partial.filter((entry) => entry.size === longest);

    if (top.length === 1) {
      return { kind: 'match', doc: top[0].doc };
    }
  }

  if (similar.length > 0) {
    similar.sort((left, right) => right.matched - left.matched);

    return { kind: 'similar', docs: similar.slice(0, 3).map((entry) => entry.doc) };
  }

  return { kind: 'none' };
}

/**
 * Tài liệu đang nói tới ở lượt trước ("file đó mở không được"): tin trả lời gần nhất trong
 * vài lượt cuối có đúng một tài liệu. Nhiều tài liệu thì không đoán — phải hỏi lại tên.
 */
export function contextDocumentId(
  history: { role: 'user' | 'assistant'; documentIds?: string[]; intent?: string | null }[],
  window = 8,
): string | null {
  const recent = history.slice(-window);

  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const message = recent[index];

    // Tin gợi ý chờ xác nhận chỉ là đoán của bot, chưa phải tài liệu người dùng đang nói tới.
    if (message.intent === 'report-confirm') {
      continue;
    }

    if (message.role === 'assistant' && message.documentIds?.length) {
      return message.documentIds.length === 1 ? message.documentIds[0] : null;
    }
  }

  return null;
}

/**
 * Lý do ngắn để điền sẵn vào form báo lỗi (form yêu cầu ≥ 10 ký tự). `null` khi không nhận
 * ra lý do: form mở trống để sinh viên tự viết.
 */
export function reportReasonText(
  question: string,
  title: string,
): string | null {
  const titleWords = new Set(normalizeText(title).split(' '));
  const words = chatText(question)
    .split(' ')
    .filter((word) => word && !titleWords.has(word));
  const text = words.join(' ');
  const has = (pattern: RegExp) => pattern.test(text);

  if (has(/\b(thieu|mat|khuyet) trang\b/)) return 'Thiếu trang';
  if (has(/\bthieu (noi dung|chuong|phan|bai|slide)\b/)) return 'Thiếu nội dung';
  if (has(/\bsai chinh ta\b/)) return 'Sai chính tả';
  if (has(/\b(chua|khong) (dung|chinh xac|khop)\b/)) return 'Nội dung chưa đúng';
  if (has(/\b(sai|nham|lech) (noi dung|kien thuc|dap an|cong thuc)\b/))
    return 'Sai nội dung';
  if (has(/\b(trung lap|bi trung)\b/)) return 'Nội dung bị trùng lặp';
  if (has(/\b(nhoe|kho doc|khong ro)\b/)) return 'Nội dung mờ, khó đọc';

  if (has(/\btai\b.*\bkhong\b|\bkhong tai\b/)) return 'Không tải được tệp';
  if (has(/\b(xem|doc)\b.*\bkhong\b|\bkhong (xem|doc)\b/))
    return 'Không xem được tệp';
  if (has(/\b(mo|vao|chay|load)\b.*\bkhong\b|\bkhong (mo|vao|chay|load)\b/))
    return 'Không mở được tệp';

  if (has(/\b(hong|chet|vo|hu|loi file|file loi)\b/)) return 'Tệp bị hỏng';
  if (has(/\bsai\b/)) return 'Sai nội dung';
  if (has(/\bthieu\b/)) return 'Thiếu nội dung';

  return null;
}

/**
 * Từ chức năng trong câu than phiền: tài liệu, chỉ định, mức độ, động từ dùng, từ nói về chỗ
 * lỗi… Bỏ hết những từ này mà còn lại từ khác thì người hỏi đang **nêu một cái tên**.
 * Giữ dấu: "đó" (chỉ định) khác "đồ" (trong "đồ thị").
 */
const FILLER = new Set(
  (
    'tài tai liệu lieu file bài bai tệp tep pdf docx pptx slide này nay đó do ấy kia trên tren vừa vua rồi roi ' +
    'bị bi lỗi loi hỏng hong sai thiếu thieu chưa chua không khong đúng dung được duoc mở mo tải xem đọc doc ' +
    'vào vao chạy chay ko k kg khg hk hok dc đc với voi mình minh tôi toi bạn ban là la rất rat quá qua ' +
    'cái cai một mot nữa nua hiện hien tại đang dang lại lai nhé nhe ạ a ơi oi giúp giup báo bao cho xin ' +
    'vui lòng long nội noi dung trùng trung lặp lap ra chính chinh xác xac khớp khop số so lần lan vẫn van ' +
    'cũng cung còn con trang chương chuong phần phan mục muc hình hinh ảnh anh'
  ).split(' '),
);

/** Câu có nêu một tên/cụm từ riêng (ngoài từ chức năng) — dùng để không lấy tài liệu của lượt trước. */
export function namesSomething(question: string): boolean {
  return question
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token && !/^\d+$/.test(token))
    .some((token) => !FILLER.has(token));
}

const AFFIRM = new Set(
  'đúng dung phải phai ừ u uh vâng vang dạ da ok oke okay yes y chuẩn chuan rồi roi vậy vay chính chinh xác xac'.split(
    ' ',
  ),
);

/** Trả lời xác nhận ngắn: "đúng", "đúng rồi", "ok", "chính xác"… */
export function isAffirmation(question: string): boolean {
  const tokens = question
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

  return tokens.length > 0 && tokens.length <= 4 && tokens.every((token) => AFFIRM.has(token));
}

const CONFIRM_WORDS = new Set(
  'đúng dung phải phai chính chinh xác xac rồi roi vậy vay'.split(' '),
);

/** "đúng", "đúng rồi", "chính xác": xác nhận một điều gì đó vừa được hỏi (khác "ok", "cảm ơn"). */
export function isBareConfirmation(question: string): boolean {
  const tokens = question
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

  return tokens.length > 0 && tokens.length <= 3 && tokens.every((token) => CONFIRM_WORDS.has(token));
}

const NEGATE = new Set(
  'không khong ko k kg khg hông hong phải phai sai no n chưa chua đâu dau'.split(' '),
);

/** Trả lời phủ định ngắn: "không", "không phải", "sai"… */
export function isNegation(question: string): boolean {
  const tokens = question
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

  return tokens.length > 0 && tokens.length <= 4 && tokens.every((token) => NEGATE.has(token));
}

/**
 * Lượt ngay trước là câu hỏi xác nhận của bot ("Có phải bạn muốn nói tới …?") và đã nhớ đúng
 * một tài liệu cùng lý do định báo.
 */
export function pendingConfirmation(
  history: {
    role: 'user' | 'assistant';
    documentIds?: string[];
    intent?: string | null;
    reportReason?: string | null;
  }[],
): { documentId: string; reason: string | null } | null {
  const last = history.at(-1);

  return last?.role === 'assistant' &&
    last.intent === 'report-confirm' &&
    last.documentIds?.length === 1
    ? { documentId: last.documentIds[0], reason: last.reportReason ?? null }
    : null;
}

/** Câu báo lỗi còn kèm yêu cầu khác ("…, với lại cho mình biết EXP"). */
export function hasExtraRequest(question: string): boolean {
  return /\b(voi lai|ngoai ra|dong thoi|cho (minh|toi) biet|con)\b/.test(
    chatText(question),
  );
}

/** Câu trả lời cố định cho luồng báo lỗi của sinh viên (không qua model, không có dấu `[…]`). */
export const REPORT_ANSWERS = {
  /** Chưa báo: hướng dẫn bấm lá cờ trên card. */
  new: (title: string) =>
    `Mình tìm thấy tài liệu "${title}". Bạn bấm lá cờ ở thẻ bên dưới, ` +
    'mô tả lỗi rồi gửi để admin kiểm tra nhé.',
  /** Đã báo rồi: không card. */
  reported: (title: string, at: string | null) =>
    `Bạn đã báo lỗi tài liệu "${title}" rồi${at ? ` (lúc ${at})` : ''}, ` +
    'vui lòng chờ admin xem xét.',
  /** Bài của chính mình: không tự báo lỗi được, không card. */
  own: (title: string) =>
    `"${title}" là tài liệu do chính bạn đăng nên không thể tự báo lỗi. ` +
    'Nếu tài liệu có lỗi, bạn xoá bài rồi đăng lại bản đúng nhé.',
  /** Có tài liệu gần giống nhưng không trùng tên. */
  similar: (titles: string[]) =>
    'Mình không thấy tài liệu nào đúng tên bạn nêu. ' +
    `Có phải bạn muốn nói tới ${titles.map((title) => `"${title}"`).join(', ')}? ` +
    (titles.length === 1
      ? 'Nếu đúng, bạn trả lời "đúng"; nếu không, bạn gửi tên tài liệu chính xác giúp mình nhé.'
      : 'Bạn gửi tên tài liệu chính xác giúp mình nhé.'),
  /** Người hỏi nêu một cái tên mơ hồ, không có tài liệu nào gần giống. */
  notFound:
    'Mình không tìm thấy tài liệu này trong thư viện. ' +
    'Bạn kiểm tra lại tên tài liệu hoặc gửi tên chính xác giúp mình nhé.',
  /** "đúng" nhưng không có gì đang chờ xác nhận. */
  nothingToConfirm:
    'Mình chưa rõ bạn đang xác nhận điều gì. Bạn cho mình biết cần tìm hoặc hỏi gì nhé.',
  /** Người hỏi bảo gợi ý sai. */
  denied: 'Vậy bạn gửi giúp mình tên tài liệu chính xác nhé.',
  /** Không biết tài liệu nào. */
  askName:
    'Bạn cho mình biết tên tài liệu bị lỗi nhé, mình sẽ tìm đúng tài liệu để bạn báo lỗi.',
  /** Sinh viên hỏi số liệu báo lỗi: ngắn gọn, không nhắc admin. */
  stats:
    'Mình không có số liệu này. Nếu bạn gặp tài liệu bị lỗi, hãy cho mình biết tên tài liệu nhé.',
  extra: ' Còn câu hỏi khác của bạn, bạn gửi lại riêng giúp mình nhé.',
} as const;