/**
 * Nhận diện ý định "báo lỗi tài liệu" trong câu hỏi chat.
 *
 * Model trả lời theo `<rules>` nên có thể quên trả card; ở đây backend tự nhận ra để
 * luôn tìm đúng tài liệu và trả card dẫn sang trang thư viện (nơi có nút báo lỗi).
 */

/** Câu nói tài liệu/tệp — phải có thì mới coi là báo lỗi tài liệu. */
const DOCUMENT_PATTERNS = [
  /\btai lieu\b/,
  /\bfile\b/,
  /\bbai giang\b/,
  /\bbai\b/,
  /\bpdf\b/,
  /\bdocx\b/,
  /\bpptx\b/,
  /\bslide\b/,
];

/**
 * Từ chỉ tài liệu đang có vấn đề: lỗi, hỏng, sai, thiếu, chết, vỡ, hư, sứt, nhầm, lệch…
 *
 * Đây là nhóm từ đóng, không phải danh sách câu, nên cách nói mới như "tài liệu ww bị sai"
 * vẫn nhận ra mà không phải thêm cụm mỗi lần.
 */
const PROBLEM_WORDS = new Set([
  'loi',
  'hong',
  'sai',
  'thieu',
  'chet',
  'vo',
  'hu',
  'sot',
  'nham',
  'lech',
]);

/** Động từ dùng tài liệu: "không mở được", "không tải được", "không xem được"… */
const USE_VERBS = new Set([
  'mo',
  'doc',
  'tai',
  'xem',
  'nghe',
  'hien',
  'vao',
  'in',
  'chay',
  'bam',
  'load',
  'play',
  'dung',
]);

/**
 * Từ đứng ngay trước một từ chỉ vấn đề nhưng đang nói về nội dung, không phải báo lỗi:
 * "tài liệu về xử lý lỗi", "cách sửa lỗi", "giải thích lỗi"…
 */
const CONTENT_MARKERS = new Set([
  've',
  'xu',
  'ly',
  'chua',
  'sua',
  'cach',
  'giai',
  'thich',
  'nguyen',
  'nhan',
  'sao',
  'loai',
  'vi',
  'du',
  'dinh',
  'nghia',
  'khai',
  'niem',
  'tom',
  'tat',
  'so',
  'sanh',
  'huong',
  'dan',
  'tim',
  'hieu',
  'tranh',
  'phong',
  'ngua',
  'cai',
  'thien',
  'debug',
  'bai',
  'tap',
]);

/** Bỏ dấu tiếng Việt để so từ khoá, giống cách nhận diện câu hỏi xếp hạng. */
export function unaccent(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (char) => (char === 'đ' ? 'd' : 'D'))
    .toLowerCase();
}

/** Từ nối và từ chỉ ngữ cảnh: không dùng để so với tiêu đề tài liệu. */
const STOP_WORDS = new Set([
  'tai',
  'lieu',
  'file',
  'bai',
  'cua',
  'trong',
  'nhung',
  'cac',
  'cho',
  'nao',
  'bao',
  'nhieu',
  'luot',
  'loi',
  'hong',
  'sai',
  'thieu',
  'sot',
  'nham',
  'bi',
  'la',
  'gi',
  've',
  'mot',
  'nay',
  'do',
  'duoc',
  'khong',
  'hay',
  'thi',
  'roi',
  'dang',
]);

/**
 * Từ có nghĩa trong câu hỏi, đã bỏ dấu và bỏ từ nối (dùng để so tiêu đề tài liệu).
 *
 * Giữ từ từ 2 ký tự: tên tài liệu thật có thể ngắn ("ww", "JS", "C#"), bỏ hết từ ngắn thì
 * không so được với tiêu đề.
 */
export function unaccentWords(question: string): string[] {
  const words = normalizeText(question)
    .split(' ')
    .filter((word) => word.length >= 2 && !STOP_WORDS.has(word));

  return [...new Set(words)];
}

/** Bỏ dấu và gộp dấu câu thành khoảng trắng để so từ khoá. */
export function normalizeText(question: string): string {
  return unaccent(question)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Viết tắt thường gặp khi chat ("mở k được", "ko xem dc"). Đây là nhóm đóng và chỉ dùng để
 * nhận diện câu báo lỗi, không dùng để so tên tài liệu.
 */
const TEENCODE = new Map([
  ['k', 'khong'],
  ['ko', 'khong'],
  ['kg', 'khong'],
  ['khg', 'khong'],
  ['hk', 'khong'],
  ['hok', 'khong'],
  ['kh', 'khong'],
  ['dc', 'duoc'],
]);

/** `normalizeText` + đổi viết tắt chat về từ đầy đủ (đã bỏ dấu). */
export function chatText(question: string): string {
  return normalizeText(question)
    .split(' ')
    .map((word) => TEENCODE.get(word) ?? word)
    .join(' ');
}

/** Câu có nói tới tài liệu/tệp ("tài liệu", "file", "bài giảng", "pdf"…). */
export function mentionsDocument(question: string): boolean {
  const text = chatText(question);

  return DOCUMENT_PATTERNS.some((pattern) => pattern.test(text));
}

/** Câu có nói tài liệu đang có vấn đề (lỗi, thiếu, sai, không mở được…), chưa cần nêu tên. */
export function problemIntent(question: string): boolean {
  return hasProblemClaim(chatText(question));
}

/** Câu hỏi/yêu cầu lấy thông tin: có những từ này thì không coi là than phiền. */
const REQUEST_PATTERN =
  /\b(nao|gi|sao|bao nhieu|the nao|tom tat|giai thich|liet ke|so sanh|huong dan|trinh bay|tim|cho biet|co the)\b/;

/**
 * Than phiền mềm: "chưa đúng", "không chính xác", "không khớp"… Không liệt kê từng cách nói:
 * chỉ cần có "chưa/không" và câu không phải một câu hỏi hay yêu cầu lấy thông tin. Vì dễ nhầm
 * hơn từ chỉ vấn đề cứng, nơi dùng phải kèm điều kiện đã xác định được tài liệu (nêu tên
 * hoặc đang nói tới ở lượt trước).
 */
export function softComplaintIntent(question: string): boolean {
  const words = chatText(question).split(' ').filter(Boolean);
  const text = words.join(' ');

  return (
    words.some((word) => word === 'chua' || word === 'khong') &&
    !REQUEST_PATTERN.test(text) &&
    // "…có chương 2 không?" là câu hỏi có/không, không phải than phiền.
    words.at(-1) !== 'khong' &&
    !/\bco\b.*\bkhong\b/.test(text)
  );
}

/** Người hỏi đang báo một tài liệu bị lỗi (kèm tên tài liệu hoặc không). */
export function reportIntent(question: string): boolean {
  return mentionsDocument(question) && problemIntent(question);
}

/**
 * Câu có nói tài liệu đang có vấn đề.
 *
 * Hai dạng: một từ chỉ vấn đề đứng sau tài liệu ("tài liệu ww bị sai", "file hỏng") hoặc
 * "không" + động từ dùng tài liệu ("không mở được"). Từ chỉ vấn đề đứng sau từ nói về nội
 * dung ("xử lý lỗi", "cách sửa lỗi") thì không tính.
 */
function hasProblemClaim(text: string): boolean {
  // "bị trùng", "trùng với bài khác", "trùng lặp". Không dùng từ "trung" đơn lẻ vì "Tiếng Trung".
  if (/\b(bi trung|trung (voi|lap|noi dung))\b/.test(text)) {
    return true;
  }

  const words = text.split(' ').filter(Boolean);

  return words.some((word, index) => {
    if (word === 'khong') {
      return (
        USE_VERBS.has(words[index + 1]) ||
        USE_VERBS.has(words[index + 2]) ||
        // "mở không được", "tải không được": động từ đứng trước "không".
        (USE_VERBS.has(words[index - 1]) && words[index + 1] === 'duoc')
      );
    }

    if (!PROBLEM_WORDS.has(word)) {
      return false;
    }

    const previous = words[index - 1];

    // Đứng sau một từ chỉ vấn đề khác ("lỗi sai số") thì từ đầu đã là tín hiệu báo lỗi.
    return (
      previous === undefined ||
      (!CONTENT_MARKERS.has(previous) && !PROBLEM_WORDS.has(previous))
    );
  });
}

/** Cụm hỏi về lượt báo lỗi — admin dùng để hỏi số liệu trang **Tài liệu bị báo lỗi**. */
const ADMIN_REPORT_PATTERNS = [
  /\bbao loi\b/,
  /\bbi bao\b/,
  /\bbi report\b/,
  /\bbao report\b/,
  /\bluot bao\b/,
  /\bbao cao loi\b/,
  // "Báo cáo mới nhất là gì?": admin gọi lượt báo lỗi là "báo cáo".
  /\bbao cao\b.*\b(loi|moi nhat|gan nhat)\b/,
];

/**
 * Câu hỏi về SỐ LIỆU báo lỗi: tài liệu nào bị báo nhiều nhất, bao nhiêu lượt báo, danh sách
 * tài liệu bị báo. Đây là dữ liệu của admin; sinh viên hỏi thì từ chối.
 */
const REPORT_STATS_PATTERNS = [
  /\bbi bao\b/,
  /\bluot bao\b/,
  /\bbi report\b/,
  /\bbao report\b/,
  /\bthong ke\b.*\bbao loi\b/,
  /\bbao loi\b.*\b(nhieu nhat|bao nhieu|thong ke)\b/,
  /\b(nhieu nhat|bao nhieu)\b.*\bbao loi\b/,
  /\btai lieu nao\b.*\bbao loi\b/,
  /\bdanh sach\b.*\bbao loi\b/,
  // "Có bao nhiêu báo cáo lỗi?", "báo cáo lỗi nhiều nhất"
  /\b(bao nhieu|nhieu nhat)\b.*\bbao cao\b/,
  /\bbao cao\b.*\b(bao nhieu|nhieu nhat)\b/,
];

/** Người hỏi đang hỏi số liệu báo lỗi chứ không báo một tài liệu cụ thể. */
export function reportStatsIntent(question: string): boolean {
  const text = normalizeText(question);

  return REPORT_STATS_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Admin đang hỏi về báo lỗi: số lượt báo, tài liệu nào bị báo, hoặc một tài liệu cụ thể.
 * Không cần nói tên tài liệu — câu "có bao nhiêu báo lỗi" vẫn cần số liệu thật.
 */
export function adminReportIntent(question: string): boolean {
  const text = normalizeText(question);

  return ADMIN_REPORT_PATTERNS.some((pattern) => pattern.test(text));
}

/** Cụm hỏi đúng lượt báo gần nhất: "ai vừa báo lỗi", "báo cáo mới nhất". */
const LATEST_REPORT_PATTERNS = [
  /\bmoi nhat\b/,
  /\bgan nhat\b/,
  /\bvua bao\b/,
  /\bvua report\b/,
  /\bmoi bao\b/,
  /\bai (vua|moi) bao\b/,
  /\bnguoi (vua|moi) bao\b/,
];

/** Cụm hỏi DANH SÁCH tài liệu bị báo lỗi. */
const REPORT_LIST_PATTERNS = [
  /\bdanh sach\b/,
  /\bnhung tai lieu\b/,
  /\btai lieu nao\b/,
  /\bcac tai lieu\b/,
  /\bbao nhieu tai lieu\b/,
];

/**
 * Admin hỏi danh sách tài liệu bị báo lỗi (không nêu đúng một tên).
 *
 * Chỉ khi đó mới trả nhiều card; câu "báo lỗi bài này giúp tôi" không nêu tên bài nên
 * không có card nào.
 */
export function reportListIntent(question: string): boolean {
  const text = normalizeText(question);

  return REPORT_LIST_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Admin hỏi đúng MỘT lượt báo gần nhất (ai báo, báo gì, lúc nào).
 *
 * Khi đó card chỉ được là tài liệu của lượt báo đó, không phải ba tài liệu báo gần nhất.
 */
export function latestReportIntent(question: string): boolean {
  const text = normalizeText(question);

  return (
    adminReportIntent(question) &&
    LATEST_REPORT_PATTERNS.some((pattern) => pattern.test(text))
  );
}
