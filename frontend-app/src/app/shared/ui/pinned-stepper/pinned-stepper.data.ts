export type PinnedStepperStepId = 'search' | 'read' | 'review' | 'share';

export type PinnedStepperShot = {
  /** Đường dẫn ảnh chụp màn hình (đặt trong src/assets/pinned-stepper/). */
  src: string;
  /** Mô tả ảnh cho trình đọc màn hình. */
  alt: string;
  /** Tên trang hiển thị trên thanh tiêu đề của khung trình duyệt giả. */
  page: string;
  /** Gợi ý nội dung cần chụp; chỉ hiện ở ô giữ chỗ khi chưa có ảnh. */
  hint: string;
};

export type PinnedStepperCta = {
  label: string;
  href: string;
};

export type PinnedStepperStep = {
  id: PinnedStepperStepId;
  title: string;
  text: string;
  cta?: PinnedStepperCta;
  shot: PinnedStepperShot;
};

/** @deprecated Nền nay cố định #0f2d33, không còn đổi màu theo bước. Giữ lại để mã cũ không lỗi biên dịch. */
export type PinnedStepperTone = {
  top: string;
  bottom: string;
  glow: string;
  glow2: string;
};

export type PinnedStepperData = {
  title: string;
  text: string;
  steps: PinnedStepperStep[];
  /** @deprecated Không còn được dùng. */
  tones?: PinnedStepperTone[];
};

export const DEFAULT_PINNED_STEPPER: PinnedStepperData = {
  title: 'Làm chủ tài liệu chỉ với 4 bước',
  text: 'Bài giảng, đề cương và đề thi do sinh viên đóng góp được gom về một nơi: tìm nhanh, đọc ngay trên web và cùng tải lên chia sẻ',
  steps: [
    {
      id: 'search',
      title: 'Tìm đúng môn, đúng tài liệu',
      text: 'Tra cứu theo từ khóa, môn học, loại tệp và thứ tự hiển thị. Bộ lọc lưu trực tiếp trên URL để bạn gửi link đúng danh sách tài liệu cho bạn bè',
      shot: {
        src: 'assets/pinned-stepper/01-tim-kiem.png',
        alt: 'Trang thư viện tài liệu với ô tìm kiếm và bộ lọc theo môn học',
        page: 'Thư viện tài liệu',
        hint: 'Trang Thư viện tài liệu: gõ từ khoá vào ô tìm kiếm, bật một bộ lọc môn (ví dụ Giải tích 1) để thấy danh sách kết quả.',
      },
    },
    {
      id: 'read',
      title: 'Đọc ngay, không rời trang',
      text: 'Xem trực tiếp toàn bộ tệp PDF, DOCX và PPTX mà không cần cài thêm phần mềm. Hệ thống vẫn hỗ trợ nút tải về khi bạn cần lưu trữ',
      shot: {
        src: 'assets/pinned-stepper/02-doc-truc-tuyen.png',
        alt: 'Trình đọc tài liệu PDF ngay trong trang',
        page: 'Trình đọc',
        hint: 'Mở một tài liệu PDF trong trình đọc: thấy tên tài liệu, số trang và nội dung của trang đang đọc.',
      },
    },
    {
      id: 'review',
      title: 'Đánh giá và bình luận',
      text: 'Chấm sao và để lại bình luận ngay dưới mỗi tài liệu: bản nào hữu ích sẽ nổi lên, chỗ nào chưa rõ có thể trao đổi ngay bên dưới với người đăng',
      shot: {
        src: 'assets/pinned-stepper/03-danh-gia-binh-luan.png',
        alt: 'Khu vực đánh giá sao và bình luận dưới một tài liệu',
        page: 'Đánh giá và bình luận',
        hint: 'Khu vực dưới một tài liệu: điểm sao trung bình, ô viết bình luận và 2 đến 3 bình luận mẫu.',
      },
    },
    {
      id: 'share',
      title: 'Chia sẻ một lần, dùng về sau',
      text: 'Tải tệp lên, chọn môn và thêm mô tả ngắn. Tài liệu được gom vào đúng môn học để mọi người dễ tìm kiếm, giúp bạn tích điểm tăng cấp',
      shot: {
        src: 'assets/pinned-stepper/04-dang-tai-lieu.png',
        alt: 'Biểu mẫu đăng tài liệu với tệp đã tải lên, môn học và mô tả',
        page: 'Đăng tài liệu',
        hint: 'Biểu mẫu Đăng tài liệu: đã có một tệp tải lên, đã chọn môn, đã điền mô tả, thấy nút Đăng tài liệu.',
      },
    },
  ],
};
