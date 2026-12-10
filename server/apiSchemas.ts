import { z } from 'zod';
import { RATE_LIMIT_CONFIG } from '../src/config/appConfig.ts';
import { itemCategorySchema, LIMITS } from '../src/lib/validation.ts';

/**
 * Strips API keys, Bearer tokens, query secrets, and configured server secrets
 * before writing anything to server logs.
 *
 * @param input - Raw error or log string to sanitize.
 */
export function redactSecrets(input: string): string {
  let sanitized = String(input ?? '');

  const runtimeSecrets = [process.env.GEMINI_API_KEY, process.env.HANDOVER_CODE_SECRET].filter(
    (s): s is string => typeof s === 'string' && s.trim().length >= 8
  );
  for (const secret of runtimeSecrets) {
    sanitized = sanitized.split(secret).join('[REDACTED]');
  }

  return sanitized
    .replace(/AIza[0-9A-Za-z_-]{15,}/g, '[REDACTED_API_KEY]')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/([?&](?:key|api_key|apikey|token|secret)=)[^&\s"']+/gi, '$1[REDACTED]');
}

/**
 * Result of consuming a single request quota token for an authenticated user.
 */
export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Bounded per-user sliding-window rate limiter to protect AI and handover routes
 * without unbounded memory growth.
 */
export class UserRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxEntries: number;

  constructor(
    maxRequests: number = RATE_LIMIT_CONFIG.AI_MAX_REQUESTS,
    windowMs: number = RATE_LIMIT_CONFIG.WINDOW_MS,
    maxEntries: number = RATE_LIMIT_CONFIG.MAX_TRACKED_USERS
  ) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.maxEntries = maxEntries;
  }

  /**
   * Consumes one quota unit for `uid` at timestamp `now`.
   *
   * @param uid - Authenticated Firebase user ID.
   * @param now - Epoch milliseconds (defaults to `Date.now()`).
   */
  consume(uid: string, now = Date.now()): RateLimitResult {
    const existing = this.buckets.get(uid);
    if (!existing || now >= existing.resetAt) {
      if (this.buckets.size >= this.maxEntries) {
        this.prune(now);
      }
      this.buckets.set(uid, { count: 1, resetAt: now + this.windowMs });
      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - 1),
        retryAfterSeconds: 0,
      };
    }

    if (existing.count >= this.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - existing.count),
      retryAfterSeconds: 0,
    };
  }

  /** Clears all tracked user buckets (used in tests). */
  clear(): void {
    this.buckets.clear();
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets.entries()) {
      if (now >= bucket.resetAt) {
        this.buckets.delete(key);
      }
    }
    if (this.buckets.size >= this.maxEntries) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey) this.buckets.delete(oldestKey);
    }
  }
}

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/** Strict Zod schema for `POST /api/ai/extract-attributes`. */
export const extractSchema = z
  .object({
    type: z.enum(['lost', 'found']),
    title: z.string().trim().min(LIMITS.TITLE_MIN).max(LIMITS.TITLE_MAX),
    category: itemCategorySchema,
    description: z.string().trim().min(LIMITS.DESCRIPTION_MIN).max(LIMITS.DESCRIPTION_MAX),
    distinctiveTraits: z.string().trim().max(LIMITS.TRAITS_MAX).default(''),
    sourceLanguage: z.enum(['en', 'hi', 'te']).optional(),
    imageBase64: z
      .string()
      .max(3_000_000, 'Encoded image exceeds maximum allowed payload size.')
      .regex(BASE64_PATTERN, 'Image payload must be valid base64 data.')
      .optional(),
    imageMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
  })
  .strict()
  .refine(
    (data) => Boolean(data.imageBase64) === Boolean(data.imageMimeType),
    'imageBase64 and imageMimeType must either both be provided or both omitted.'
  );

/** Strict Zod schema for public item summaries passed into matching & investigation routes. */
export const itemSummarySchema = z
  .object({
    title: z.string().max(LIMITS.TITLE_MAX),
    category: itemCategorySchema,
    description: z.string().max(LIMITS.DESCRIPTION_MAX),
    distinctiveTraits: z.string().max(LIMITS.TRAITS_MAX),
    locationArea: z.string().max(LIMITS.LOCATION_MAX),
    eventTime: z.string().max(40),
    hasPrivateClue: z.boolean().optional(),
    extractedAttributes: z
      .object({
        category: itemCategorySchema,
        colors: z.array(z.string().max(40)).max(8),
        brand: z.string().max(80),
        shape: z.string().max(80),
        materials: z.array(z.string().max(60)).max(8),
        marks: z.array(z.string().max(100)).max(10),
        keywords: z.array(z.string().max(60)).max(15),
        summary: z.string().max(400),
        source: z.enum(['multimodal', 'text-only']),
        detectedLanguage: z.enum(['en', 'hi', 'te', 'other']).optional(),
        analyzedAt: z.string().max(40),
      })
      .strict(),
  })
  .strict();

/** Strict Zod schema for `POST /api/ai/score-match` and `POST /api/ai/investigate`. */
export const scoreMatchSchema = z
  .object({
    lost: itemSummarySchema,
    found: itemSummarySchema,
  })
  .strict();

/** Strict Zod schema for `POST /api/ai/verification-questions`. */
export const verificationQuestionsSchema = z
  .object({
    itemTitle: z.string().trim().min(2).max(LIMITS.TITLE_MAX),
    category: itemCategorySchema,
    publicDescription: z.string().trim().min(5).max(LIMITS.DESCRIPTION_MAX),
    distinctiveTraits: z.string().trim().max(LIMITS.TRAITS_MAX).default(''),
    privateClue: z.string().trim().max(LIMITS.HIDDEN_DETAIL_MAX).optional(),
    privateNotes: z.string().trim().max(LIMITS.PRIVATE_NOTES_MAX).optional(),
  })
  .strict();

/** Strict Zod schema for `POST /api/ai/evaluate-answers`. */
export const evaluateAnswersSchema = z
  .object({
    itemTitle: z.string().trim().min(2).max(LIMITS.TITLE_MAX),
    questions: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(20),
            prompt: z.string().trim().min(5).max(300),
            topic: z.string().trim().min(1).max(80),
          })
          .strict()
      )
      .length(3),
    answers: z.array(z.string().trim().min(1).max(LIMITS.ANSWER_MAX)).length(3),
    privateClue: z.string().trim().max(LIMITS.HIDDEN_DETAIL_MAX).optional(),
  })
  .strict();

/** Strict Zod schema for `POST /api/handover/issue`. */
export const issueHandoverSchema = z
  .object({
    recoveryRecordId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[a-zA-Z0-9_-]+$/),
  })
  .strict();

/** Strict Zod schema for `POST /api/handover/verify`. */
export const verifyHandoverSchema = z
  .object({
    recoveryRecordId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[a-zA-Z0-9_-]+$/),
    code: z.string().trim().min(4).max(200),
  })
  .strict();
