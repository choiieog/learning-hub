-- Báo lỗi tài liệu: mỗi người chỉ báo một lần cho mỗi tài liệu.
CREATE TABLE "DocumentReport" (
    "id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentReport_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DocumentReport_documentId_reporterId_key" ON "DocumentReport"("documentId", "reporterId");

CREATE INDEX "DocumentReport_documentId_createdAt_idx" ON "DocumentReport"("documentId", "createdAt");

ALTER TABLE "DocumentReport" ADD CONSTRAINT "DocumentReport_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DocumentReport" ADD CONSTRAINT "DocumentReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
