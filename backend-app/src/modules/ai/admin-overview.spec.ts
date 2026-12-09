import { usageWindows } from './admin-overview.service';

/**
 * Ranh giới tháng là chỗ dễ sai nhất của khung thống kê: ngày 31 thì "tháng này" bắt đầu
 * trước cửa sổ 30 ngày, nếu chỉ quét 30 ngày sẽ đếm thiếu bài gửi ngày 1.
 */
describe('usageWindows', () => {
  it('tính mốc ngày theo giờ Việt Nam (UTC+7)', () => {
    // 10:00 ngày 04/12/2026 giờ VN.
    const windows = usageWindows(new Date('2026-12-04T03:00:00Z'));

    expect(windows.todayStart.toISOString()).toBe('2026-12-03T17:00:00.000Z');
    expect(windows.weekStart.toISOString()).toBe('2026-11-27T17:00:00.000Z');
    expect(windows.twoWeeksStart.toISOString()).toBe('2026-11-20T17:00:00.000Z');
    expect(windows.statsStart.toISOString()).toBe('2026-11-04T17:00:00.000Z');
    expect(windows.monthStart.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    // Tháng bắt đầu muộn hơn cửa sổ 30 ngày ⇒ quét theo cửa sổ 30 ngày.
    expect(windows.scanStart.toISOString()).toBe(windows.statsStart.toISOString());
  });

  it('ngày 31 quét từ đầu tháng để "tháng này" không đếm thiếu', () => {
    const windows = usageWindows(new Date('2026-12-31T03:00:00Z'));

    expect(windows.statsStart.toISOString()).toBe('2026-12-01T17:00:00.000Z');
    expect(windows.monthStart.toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(windows.monthStart.getTime()).toBeLessThan(windows.statsStart.getTime());
    expect(windows.scanStart.toISOString()).toBe(windows.monthStart.toISOString());
  });

  it('ngày 1 đầu tháng: "tháng này" chỉ tính hôm nay', () => {
    const windows = usageWindows(new Date('2027-01-01T03:00:00Z'));

    expect(windows.todayStart.toISOString()).toBe('2026-12-31T17:00:00.000Z');
    expect(windows.monthStart.toISOString()).toBe(windows.todayStart.toISOString());
    expect(windows.statsStart.toISOString()).toBe('2026-12-02T17:00:00.000Z');
    expect(windows.scanStart.toISOString()).toBe(windows.statsStart.toISOString());
  });
});
