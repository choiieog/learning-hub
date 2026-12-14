/**
 * Ngưỡng cấp → lượt tải cộng thêm khi một bài được duyệt.
 *
 * Một nguồn cho cả popup hết lượt và nhãn “Không giới hạn” ở hồ sơ, để đổi ngưỡng chỉ
 * phải sửa một chỗ. Phải khớp `backend-app/src/common/constants/download.constants.ts`.
 */

/** Từ cấp này trở lên tải không giới hạn. */
export const UNLIMITED_DOWNLOAD_LEVEL = 10;

/** Nhãn dùng chung cho trường hợp không giới hạn. */
export const UNLIMITED_DOWNLOAD_LABEL = 'Không giới hạn';

/** Các bậc cộng lượt; bậc cuối (không giới hạn) do `UNLIMITED_DOWNLOAD_LEVEL` quyết định. */
const REWARD_TIERS = [
  { from: 1, to: 2, credits: 3 },
  { from: 3, to: 4, credits: 4 },
  { from: 5, to: 9, credits: 5 },
];

export interface DownloadRewardTier {
  /** Tên bậc hiện trên popup, vd. "Cấp 1 – 2". */
  levels: string;
  /** Phần thưởng hiện trên popup, vd. "+3 lượt". */
  reward: string;
}

/** Bảng cấp → lượt tải của popup, đã ở dạng hiển thị. */
export const DOWNLOAD_REWARD_TIERS: DownloadRewardTier[] = [
  ...REWARD_TIERS.map((tier) => ({
    levels: `Cấp ${tier.from} – ${tier.to}`,
    reward: `+${tier.credits} lượt`,
  })),
  {
    levels: `Cấp ${UNLIMITED_DOWNLOAD_LEVEL} trở lên`,
    reward: UNLIMITED_DOWNLOAD_LABEL,
  },
];

/** Cấp hiện tại có được tải không giới hạn không. */
export function isDownloadUnlimited(level: number): boolean {
  return level >= UNLIMITED_DOWNLOAD_LEVEL;
}
