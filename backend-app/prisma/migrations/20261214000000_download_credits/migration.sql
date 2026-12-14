-- AlterTable
ALTER TABLE "User" ADD COLUMN "downloadCredits" INTEGER NOT NULL DEFAULT 0;

-- Tài khoản đã xác thực trước tính năng này được 1 lượt tải như tài khoản mới.
UPDATE "User" SET "downloadCredits" = 1 WHERE "emailVerifiedAt" IS NOT NULL;
