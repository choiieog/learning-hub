-- CreateEnum
CREATE TYPE "DownloadReason" AS ENUM ('VERIFY', 'DOCUMENT_APPROVED', 'DOWNLOAD');

-- CreateTable
CREATE TABLE "DownloadLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "reason" "DownloadReason" NOT NULL,
    "refId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DownloadLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DownloadLog_userId_createdAt_idx" ON "DownloadLog"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "DownloadLog" ADD CONSTRAINT "DownloadLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Lượt có sẵn từ migration trước chưa có dòng log: ghi bù để tổng delta khớp số dư.
INSERT INTO "DownloadLog" ("id", "userId", "delta", "reason", "refId", "createdAt")
SELECT gen_random_uuid()::text, "id", 1, 'VERIFY', NULL, COALESCE("emailVerifiedAt", CURRENT_TIMESTAMP)
FROM "User"
WHERE "downloadCredits" > 0 AND "emailVerifiedAt" IS NOT NULL;
