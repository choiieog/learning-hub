/**
 * Hằng số dùng chung cho module AI.
 *
 * `EMBEDDING_DIMENSIONS` phải khớp cột `vector(1536)` trong migration
 * `20261201180000_ai_document_chunks` và `AI_EMBED_DIM`. Đổi chiều vector = migrate
 * lại cột + re-index toàn bộ (`npm run ai:index -- --all`).
 */
export const EMBEDDING_DIMENSIONS = 1536;

/**
 * Trần số chunk mỗi tài liệu: chặn file lỗi/khổng lồ đốt hạn mức embedding.
 * Tài liệu học bình thường (PDF vài chục trang) chỉ tốn 20–80 chunk.
 */
export const MAX_CHUNKS_PER_DOCUMENT = 200;
