-- Xoá hội thoại không xoá hẳn tin nữa: đánh dấu để ẩn khỏi lịch sử mà vẫn đếm vào
-- hạn mức 20 lượt hỏi mỗi ngày. Nhờ vậy xoá hội thoại không mở lại hạn mức.
ALTER TABLE "ChatMessage" ADD COLUMN "clearedAt" TIMESTAMP(3);
