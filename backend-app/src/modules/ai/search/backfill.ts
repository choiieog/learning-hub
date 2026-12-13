import '../../../config/load-env';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { AiIndexService } from './ai-index.service';
import { GeminiClient } from '../gemini.client';

/**
 * Backfill index cho trợ lý AI.
 *
 *   npm run ai:index          # chỉ tài liệu APPROVED chưa có chunk
 *   npm run ai:index -- --all # re-index tất cả (đổi model / chunking / chiều vector)
 *
 * Chạy được nhiều lần: mỗi tài liệu xoá chunk cũ trước khi ghi chunk mới.
 * Cần `GEMINI_API_KEY` và Postgres đã có extension `vector`.
 */
async function main(): Promise<void> {
  const force = process.argv.includes('--all');
  const gemini = new GeminiClient();

  if (!gemini.enabled) {
    console.error(
      'Thiếu GEMINI_API_KEY trong backend-app/.env — không index được tài liệu nào.',
    );
    process.exitCode = 1;
    return;
  }

  const prisma = new PrismaService();
  await prisma.$connect();

  try {
    const summary = await new AiIndexService(prisma, gemini).indexApprovedDocuments({
      force,
      log: console.log,
    });

    console.log(
      `\nXong: ${summary.indexed}/${summary.scanned} tài liệu APPROVED được index ` +
        `(${summary.chunks} chunk), ${summary.skipped} bỏ qua, ${summary.failed} lỗi.`,
    );

    if (summary.failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
