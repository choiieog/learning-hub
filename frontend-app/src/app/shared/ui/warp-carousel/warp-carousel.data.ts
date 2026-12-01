/**
 * Kiểu dữ liệu và bộ thẻ mặc định của Warp Carousel.
 * Ba thẻ mặc định tương ứng ba loại tệp: PDF, DOCX, PPTX, dùng màu nhận diện của từng loại:
 *  - PDF  : đỏ Adobe Acrobat       (#FA0F00)
 *  - DOCX : xanh dương Microsoft Word       (#2B579A / #185ABD / #41A5EE)
 *  - PPTX : cam đỏ Microsoft PowerPoint (#D24726 / #ED6C47 / #FF8F6B)
 */

/** Hình nhỏ bên dưới chữ số lớn. */
export type WarpCardDetail = 'slider' | 'ring' | 'wave' | 'cross' | 'none';

/** Một thẻ trên vòng quay. */
export interface WarpCard {
  /** Tiêu đề hai dòng, góc trên trái. Dùng "\n" để xuống dòng. */
  title: string;
  /** Chữ số lớn mảnh, ví dụ "25". */
  value: string;
  /** Đơn vị nhỏ phía trên bên phải chữ số, ví dụ "%". */
  unit?: string;
  /** Nhãn nhỏ ở góc dưới trái. */
  footer?: string;
  /** Mesh gradient: 42 màu, lưới 6 x 7 đọc từng hàng từ trên trái, làm mượt bằng B-spline. Ít màu hơn sẽ được rải đều. */
  mesh?: string[];
  /** Màu chữ số, từ trái sang phải. */
  numeral?: [string, string];
  /** Màu quầng sáng thẻ này hắt lên mép trên và dưới khi đang quay mặt về phía người xem. */
  glow?: string;
  /** Hình nhỏ dưới chữ số. */
  detail?: WarpCardDetail;
  /** Màu nhấn của hình nhỏ: núm trượt, vạch sóng, các vạch của vòng. */
  accent?: string;
  /** Nhãn cho hình nhỏ: hai đầu thanh trượt, hoặc nhãn viên thuốc và hai huy hiệu của chữ thập. */
  labels?: string[];
  /** Chữ phần mở rộng tệp vẽ trên biểu tượng trang giấy ở góc dưới phải, ví dụ "PDF". */
  badge?: string;
  /** Màu chữ của nhãn trên biểu tượng tệp (thường là màu thương hiệu đậm). */
  badgeInk?: string;
}

export const DEFAULT_FONT =
  '"Inter", "SF Pro Display", "SF Pro Text", -apple-system, BlinkMacSystemFont, system-ui, "Helvetica Neue", Arial, sans-serif';

export const WARP_CAROUSEL_CARDS: WarpCard[] = [
  // ---- PDF: đỏ Adobe Acrobat ----
  {
    title: 'Tài liệu PDF\ngiữ nguyên bố cục',
    value: '100',
    unit: '%',
    footer: 'Hiển thị giống nhau mọi nơi',
    detail: 'ring',
    badge: 'PDF',
    badgeInk: '#d40e00',
    numeral: ['#ff9d90', '#fff3f1'],
    accent: '#ff6a5a',
    glow: '#fa2a1c',
    mesh: ['#3e0305', '#4a0406', '#550507', '#550507', '#490406', '#3b0305', '#580505', '#5e0606', '#580506', '#540506', '#4f0404', '#460404', '#700705', '#720805', '#470403', '#270202', '#4b0402', '#640603', '#7e0905', '#800904', '#4c0503', '#120101', '#5d0703', '#9a0b04', '#720905', '#8c0b05', '#830f09', '#84160f', '#b73a30', '#ea5247', '#960f07', '#a61108', '#b01d13', '#e63e30', '#fd8175', '#fc9389', '#b91409', '#c0150a', '#ab1a11', '#de3427', '#e1382a', '#b31f16'],
  },
  // ---- DOCX: xanh dương Microsoft Word ----
  {
    title: 'Văn bản Word\ndễ chỉnh sửa',
    value: '85',
    unit: '%',
    footer: 'Soạn thảo linh hoạt',
    detail: 'slider',
    labels: ['Thu nhỏ', 'Phóng to'],
    badge: 'DOCX',
    badgeInk: '#185abd',
    numeral: ['#8cc8ff', '#f2f9ff'],
    accent: '#6db6ff',
    glow: '#2f7de1',
    mesh: ['#0c2148', '#0c2657', '#0b2961', '#0b275f', '#091f4a', '#071839', '#142f5e', '#13346d', '#0b285e', '#0a2558', '#0a2452', '#091e45', '#1f437c', '#1e4585', '#0d2753', '#071838', '#0a224c', '#0b2553', '#20447e', '#1e4581', '#0d244a', '#030c20', '#0b2752', '#103876', '#183971', '#1b4585', '#163e75', '#174375', '#3a6ca4', '#4071b0', '#123879', '#17468f', '#215c9f', '#3a8fd3', '#8bbade', '#8ab2d9', '#114091', '#134492', '#1d579e', '#3387d1', '#3a89d2', '#275fa3'],
  },
  // ---- PPTX: cam đỏ Microsoft PowerPoint ----
  {
    title: 'Bài thuyết trình\nPowerPoint',
    value: '24',
    unit: 'slide',
    footer: 'Trình chiếu mượt mà',
    detail: 'cross',
    labels: ['Trình chiếu', 'vào', 'ra'],
    badge: 'PPTX',
    badgeInk: '#c43e1c',
    numeral: ['#ffc4a8', '#fff5ee'],
    accent: '#ff9a73',
    glow: '#ee6a3f',
    mesh: ['#3d1105', '#561807', '#641c08', '#641c08', '#4e1607', '#3e1206', '#521706', '#631c08', '#661d09', '#5a1a09', '#571a09', '#4b1709', '#631d08', '#74220a', '#491507', '#2b0c04', '#4d180a', '#5e1e0e', '#702109', '#77230b', '#4c1709', '#1b0701', '#5a1f11', '#91331b', '#6c200a', '#75250e', '#7a2d19', '#813a26', '#bb6d53', '#d4775a', '#8d290d', '#892b12', '#aa462b', '#e17959', '#ecaf91', '#e8a689', '#a83110', '#a83313', '#a13e23', '#c66144', '#d87051', '#a14830'],
  },
];
