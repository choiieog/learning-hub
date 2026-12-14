/**
 * Lượt tải tài liệu của sinh viên — nguồn sự thật duy nhất cho backend, prompt AI và UI.
 *
 * Quy tắc (đã chốt với sản phẩm):
 * - tài khoản xác thực email xong được 1 lượt;
 * - mỗi bài được admin duyệt cộng thêm lượt theo cấp của tác giả lúc duyệt;
 * - mỗi lần tải trừ 1 lượt, tải lại cùng một tệp vẫn trừ;
 * - cấp 10 trở lên tải không giới hạn (không trừ lượt);
 * - tải bài của chính mình và admin thì không trừ.
 */

/** Lượt tải cộng khi tài khoản xác thực email thành công. */
export const VERIFY_DOWNLOAD_CREDITS = 1;

/** Từ cấp này trở lên không giới hạn lượt tải. */
export const UNLIMITED_DOWNLOAD_LEVEL = 10;

/** Cấp hiện tại có được tải không giới hạn không. */
export function isDownloadUnlimited(level: number): boolean {
  return level >= UNLIMITED_DOWNLOAD_LEVEL;
}

/**
 * Lượt tải cộng thêm khi một bài của người ở `level` được duyệt.
 * `null` = cấp đã không giới hạn nên không cần cộng.
 */
export function downloadRewardForLevel(level: number): number | null {
  if (isDownloadUnlimited(level)) {
    return null;
  }

  if (level >= 5) {
    return 5;
  }

  return level >= 3 ? 4 : 3;
}
