/**
 * Groups every environment variable in one place with dev defaults.
 * TODO(phase 1): wrap with @nestjs/config (ConfigModule.forRoot({ load: [configuration] }))
 * and validate with Joi/zod so a missing required variable fails fast.
 */
export interface AppConfiguration {
  env: {
    isProduction: boolean;
  };
  port: number;
  /** Frontend origin, used to build the email verification link. */
  appUrl: string;
  corsOrigins: string[];
  jwt: {
    accessSecret: string;
    accessTtl: string;
    /** Same TTL as a number, because @nestjs/jwt types expiresIn as seconds. */
    accessTtlSeconds: number;
    refreshSecret: string;
    refreshTtl: string;
    refreshTtlSeconds: number;
  };
  mail: {
    /** console = print the verification link to the backend log (dev default). */
    driver: 'console' | 'smtp';
    from: string;
    smtp: {
      host: string;
      port: number;
      user: string;
      pass: string;
      /** true cho cổng 465 (SSL); 587 dùng STARTTLS nên để false. */
      secure: boolean;
    };
  };
  storage: {
    driver: 'local' | 'cloudinary' | 's3';
    uploadDir: string;
    maxUploadSizeMb: number;
  };
  /**
   * Trợ lý AI (Google Gemini). `apiKey` null = chưa cấu hình: các endpoint AI tắt,
   * phần còn lại của app vẫn chạy bình thường.
   */
  ai: {
    apiKey: string | null;
    /** Model embedding; đổi model phải re-index (`npm run ai:index -- --all`). */
    embedModel: string;
    /** Số chiều vector, phải khớp cột `vector(1536)` trong DB. */
    embedDimensions: number;
    /** Model chat rẻ nhất đang dùng; tên model hay đổi nên cấu hình qua env. */
    chatModel: string;
    /** Số tin mỗi user được gửi mỗi ngày. */
    dailyMessageLimit: number;
    /**
     * Hạn mức ngày của admin; 0 = không giới hạn. Admin ít người nhưng hỏi nhiều
     * khi kiểm duyệt nên mặc định không chặn; rate limit theo IP vẫn giữ.
     */
    adminDailyMessageLimit: number;
    /** Số chunk đưa vào context của một câu trả lời. */
    topK: number;
    /**
     * Ngưỡng điểm tương đồng tối thiểu (0..1) để một chunk được coi là "có liên quan".
     * Dưới ngưỡng ⇒ bỏ chunk khỏi context; model vẫn được gọi và trả lời theo <rules>.
     * Ngưỡng này không quyết định card trích dẫn — card theo đúng `[n]` trong câu trả lời.
     */
    minScore: number;
  };
  /** Giới hạn request theo IP cho các route nhạy cảm (xem `RateLimitGuard`). */
  rateLimit: {
    /** true khi chạy sau reverse proxy để Express đọc X-Forwarded-For. */
    trustProxy: boolean;
    login: { limit: number; windowMs: number };
    forgotPassword: { limit: number; windowMs: number };
    /** Đăng ký gửi email xác thực, nên phải chặn spam. */
    register: { limit: number; windowMs: number };
    resendVerification: { limit: number; windowMs: number };
    documentCreate: { limit: number; windowMs: number };
    /** Chat AI: chặn spam theo IP trước khi trừ hạn mức ngày của user. */
    aiChat: { limit: number; windowMs: number };
  };
  /**
   * Redis cho rate limit khi chạy nhiều instance (null = dùng bộ đếm trong RAM).
   * Ví dụ: redis://localhost:6379
   */
  redisUrl: string | null;
}

/** Parses "15m" / "7d" / "30s" / "12h" into seconds; falls back when malformed. */
function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);

  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Số thực trong khoảng 0..1 (ngưỡng điểm); sai/thiếu/ngoài khoảng thì dùng mặc định. */
function fraction(value: string | undefined, fallback: number): number {
  const parsed = Number(value);

  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1
    ? parsed
    : fallback;
}

/** Số phút → ms; sai/thiếu thì dùng mặc định. */
function minutesToMs(
  value: string | undefined,
  fallbackMinutes: number,
): number {
  const parsed = Number(value);
  const safeMinutes =
    Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackMinutes;

  return Math.round(safeMinutes * 60 * 1000);
}

/**
 * Chặn khởi động khi production thiếu/để mặc định secret JWT.
 * Trước đây quên set env vẫn chạy bình thường với `dev-access-secret`, nghĩa là
 * ai đọc source cũng ký được token `role: ADMIN`.
 */
export function assertSecureSecrets(): void {
  const config = loadConfiguration();

  if (!config.env.isProduction) {
    return;
  }

  const problems: string[] = [];
  const secretProblems: [string, string, string][] = [
    ['JWT_ACCESS_SECRET', config.jwt.accessSecret, 'dev-access-secret'],
    ['JWT_REFRESH_SECRET', config.jwt.refreshSecret, 'dev-refresh-secret'],
  ];

  for (const [name, value, devDefault] of secretProblems) {
    if (!process.env[name] || value === devDefault || value.length < 32) {
      problems.push(`${name} phải được set và dài tối thiểu 32 ký tự`);
    }
  }

  if (config.jwt.accessSecret === config.jwt.refreshSecret) {
    problems.push('JWT_ACCESS_SECRET và JWT_REFRESH_SECRET phải khác nhau');
  }

  if (problems.length > 0) {
    throw new Error(
      `Cấu hình không an toàn cho production:\n- ${problems.join('\n- ')}\n` +
        'Sinh secret bằng: openssl rand -hex 32',
    );
  }
}

function parseDuration(
  value: string | undefined,
  fallbackSeconds: number,
): number {
  const match = /^(\d+)\s*([smhd])$/.exec(value?.trim() ?? '');

  if (!match) {
    return fallbackSeconds;
  }

  const amount = Number(match[1]);
  const unit = match[2] as 's' | 'm' | 'h' | 'd';
  const secondsPerUnit = { s: 1, m: 60, h: 3600, d: 86400 }[unit];

  return amount * secondsPerUnit;
}

function loadConfiguration(): AppConfiguration {
  return {
    env: {
      isProduction: process.env.NODE_ENV === 'production',
    },
    port: Number(process.env.PORT ?? 3000),
    appUrl: process.env.APP_URL ?? 'http://localhost:4200',
    corsOrigins: (process.env.CORS_ORIGIN ?? 'http://localhost:4200').split(
      ',',
    ),
    jwt: {
      accessSecret: process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret',
      accessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
      accessTtlSeconds: parseDuration(process.env.JWT_ACCESS_TTL, 15 * 60),
      refreshSecret: process.env.JWT_REFRESH_SECRET ?? 'dev-refresh-secret',
      refreshTtl: process.env.JWT_REFRESH_TTL ?? '7d',
      refreshTtlSeconds: parseDuration(
        process.env.JWT_REFRESH_TTL,
        7 * 24 * 60 * 60,
      ),
    },
    mail: {
      driver:
        (process.env.MAIL_DRIVER as AppConfiguration['mail']['driver']) ??
        'console',
      from:
        process.env.MAIL_FROM ?? 'Learning Hub <no-reply@learninghub.local>',
      smtp: {
        host: process.env.SMTP_HOST ?? '',
        port: Number(process.env.SMTP_PORT ?? 587),
        user: process.env.SMTP_USER ?? '',
        pass: process.env.SMTP_PASS ?? '',
        secure:
          process.env.SMTP_SECURE !== undefined
            ? process.env.SMTP_SECURE === 'true'
            : Number(process.env.SMTP_PORT ?? 587) === 465,
      },
    },
    storage: {
      driver:
        (process.env.STORAGE_DRIVER as AppConfiguration['storage']['driver']) ??
        'local',
      uploadDir: process.env.UPLOAD_DIR ?? './uploads',
      maxUploadSizeMb: Number(process.env.MAX_UPLOAD_SIZE_MB ?? 20),
    },
    ai: {
      apiKey: process.env.GEMINI_API_KEY?.trim() || null,
      embedModel:
        process.env.AI_EMBED_MODEL?.trim() || 'gemini-embedding-001',
      embedDimensions: positiveInt(process.env.AI_EMBED_DIM, 1536),
      chatModel: process.env.AI_CHAT_MODEL?.trim() || 'gemini-3.5-flash-lite',
      dailyMessageLimit: positiveInt(process.env.AI_DAILY_MESSAGE_LIMIT, 20),
      // 0 = không giới hạn (mặc định cho admin); đặt > 0 để có trần an toàn.
      adminDailyMessageLimit: Number(process.env.AI_ADMIN_DAILY_LIMIT ?? 0) || 0,
      topK: positiveInt(process.env.AI_TOP_K, 6),
      minScore: fraction(process.env.AI_MIN_SCORE, 0.55),
    },
    rateLimit: {
      trustProxy: process.env.TRUST_PROXY === 'true',
      login: {
        limit: positiveInt(process.env.RATE_LIMIT_LOGIN_MAX, 10),
        windowMs: minutesToMs(process.env.RATE_LIMIT_LOGIN_WINDOW_MIN, 5),
      },
      forgotPassword: {
        limit: positiveInt(process.env.RATE_LIMIT_FORGOT_MAX, 5),
        windowMs: minutesToMs(process.env.RATE_LIMIT_FORGOT_WINDOW_MIN, 15),
      },
      register: {
        limit: positiveInt(process.env.RATE_LIMIT_REGISTER_MAX, 5),
        windowMs: minutesToMs(process.env.RATE_LIMIT_REGISTER_WINDOW_MIN, 60),
      },
      resendVerification: {
        limit: positiveInt(process.env.RATE_LIMIT_RESEND_MAX, 3),
        windowMs: minutesToMs(process.env.RATE_LIMIT_RESEND_WINDOW_MIN, 15),
      },
      documentCreate: {
        limit: positiveInt(process.env.RATE_LIMIT_DOCUMENT_MAX, 10),
        windowMs: minutesToMs(process.env.RATE_LIMIT_DOCUMENT_WINDOW_MIN, 60),
      },
      aiChat: {
        limit: positiveInt(process.env.RATE_LIMIT_AI_CHAT_MAX, 10),
        windowMs: minutesToMs(process.env.RATE_LIMIT_AI_CHAT_WINDOW_MIN, 1),
      },
    },
    redisUrl: process.env.REDIS_URL?.trim()
      ? process.env.REDIS_URL.trim()
      : null,
  };
}

export default loadConfiguration;
