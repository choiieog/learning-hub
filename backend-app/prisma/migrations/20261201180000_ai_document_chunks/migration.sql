-- Trợ lý AI: đoạn văn bản + vector embedding (pgvector) và lịch sử chat.
--
-- Viết tay vì `embedding` là kiểu native `Unsupported("vector(1536)")` — Prisma không
-- tự sinh được DDL cho cột này. `CREATE EXTENSION` phải chạy trước khi tạo bảng.
-- Cần image Postgres có pgvector (docker-compose: pgvector/pgvector:pg16) hoặc
-- `postgresql-16-pgvector` khi cài trên máy.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE "DocumentChunk" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "chunkIndex" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "tokenCount" INTEGER NOT NULL,
    "embedding" vector(1536),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentChunk_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "documentIds" TEXT[] NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DocumentChunk_documentId_chunkIndex_key"
    ON "DocumentChunk" ("documentId", "chunkIndex");

CREATE INDEX "DocumentChunk_documentId_idx" ON "DocumentChunk" ("documentId");

-- HNSW + cosine: tìm top-k theo `embedding <=> $1::vector` mà không phải quét cả bảng.
-- vector_cosine_ops khớp với toán tử `<=>` dùng trong AiSearchService.
CREATE INDEX "DocumentChunk_embedding_hnsw_idx"
    ON "DocumentChunk" USING hnsw ("embedding" vector_cosine_ops);

CREATE INDEX "ChatMessage_userId_createdAt_idx" ON "ChatMessage" ("userId", "createdAt");

ALTER TABLE "DocumentChunk"
    ADD CONSTRAINT "DocumentChunk_documentId_fkey"
    FOREIGN KEY ("documentId") REFERENCES "Document" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ChatMessage"
    ADD CONSTRAINT "ChatMessage_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
