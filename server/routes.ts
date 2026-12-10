import { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { requireFirebaseAuth } from './authMiddleware.ts';
import {
  extractItemAttributes,
  GeminiSetupError,
  generateLeakCheckedQuestions,
  isGeminiConfigured,
  runInvestigationAgent,
  scoreMatchWithGemini,
  summarizeAnswersForHumanReviewer,
} from './gemini.ts';
import { itemCategorySchema, LIMITS } from '../src/lib/validation.ts';
import { validateAppConfig } from '../src/lib/configValidation.ts';
import type { ItemRecord } from '../src/types/findora.ts';
import {
  checkCallerIsHubStaff,
  fetchAuthoritativeRecoveryRecord,
  handoverCodeService,
} from './handoverService.ts';

/**
 * Strips API keys, Bearer tokens, query secrets, and configured server secrets
 * before writing anything to server logs.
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

  constructor(maxRequests = 30, windowMs = 60_000, maxEntries = 5_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.maxEntries = maxEntries;
  }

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

export const scoreMatchSchema = z
  .object({
    lost: itemSummarySchema,
    found: itemSummarySchema,
  })
  .strict();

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

export const issueHandoverSchema = z
  .object({
    recoveryRecordId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  })
  .strict();

export const verifyHandoverSchema = z
  .object({
    recoveryRecordId: z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
    code: z.string().trim().min(4).max(200),
  })
  .strict();

function handleApiError(res: Response, err: unknown): void {
  if (err instanceof GeminiSetupError) {
    res.status(err.statusCode).json({ error: err.code, message: err.message });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: err.issues[0]?.message || 'Invalid request payload.',
    });
    return;
  }
  const rawMsg = err instanceof Error ? err.message : 'Unexpected server error';
  if (rawMsg.includes('429') || rawMsg.includes('RESOURCE_EXHAUSTED')) {
    res.status(429).json({
      error: 'GEMINI_QUOTA_EXCEEDED',
      message: 'AI analysis quota was temporarily reached. Please try again shortly.',
    });
    return;
  }
  if (rawMsg.includes('403') || rawMsg.includes('API_KEY_INVALID') || rawMsg.includes('PERMISSION_DENIED')) {
    res.status(503).json({
      error: 'GEMINI_AUTH_ERROR',
      message: 'Server Gemini API key is invalid or unauthorized. Check Settings > Secrets.',
    });
    return;
  }
  console.error('FINDORA API error:', redactSecrets(rawMsg));
  res.status(500).json({
    error: 'INTERNAL_ERROR',
    message: 'Unable to complete AI processing right now. Please retry.',
  });
}

function enforceRateLimit(limiter: UserRateLimiter, uid: string, res: Response, message: string): boolean {
  const verdict = limiter.consume(uid);
  if (!verdict.allowed) {
    res.setHeader('Retry-After', String(verdict.retryAfterSeconds));
    res.status(429).json({
      error: 'RATE_LIMITED',
      message,
      retryAfterSeconds: verdict.retryAfterSeconds,
    });
    return false;
  }
  return true;
}

function extractBearerToken(req: Request): string {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

export interface ApiRouterOptions {
  authMiddleware?: RequestHandler;
  aiRateLimiter?: UserRateLimiter;
  handoverRateLimiter?: UserRateLimiter;
}

export function createApiRouter(options: ApiRouterOptions = {}): Router {
  const router = Router();
  const auth = options.authMiddleware ?? requireFirebaseAuth;
  const aiRateLimiter = options.aiRateLimiter ?? new UserRateLimiter(30, 60_000);
  const handoverRateLimiter = options.handoverRateLimiter ?? new UserRateLimiter(20, 60_000);

  router.get('/health', (_req, res) => {
    const cfg = validateAppConfig(process.env);
    res.json({
      ok: true,
      geminiConfigured: isGeminiConfigured(),
      mapsConfigured: cfg.mapsConfigured,
      mapsMapIdConfigured: cfg.mapsMapIdConfigured,
      fcmConfigured: cfg.fcmConfigured,
    });
  });

  router.post('/ai/extract-attributes', auth, async (req, res) => {
    try {
      if (!enforceRateLimit(aiRateLimiter, req.user!.uid, res, 'Too many AI requests. Please wait a minute.')) {
        return;
      }
      const payload = extractSchema.parse(req.body);
      const attributes = await extractItemAttributes(payload);
      res.json({ attributes });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  router.post('/ai/score-match', auth, async (req, res) => {
    try {
      if (!enforceRateLimit(aiRateLimiter, req.user!.uid, res, 'Too many AI requests. Please wait a minute.')) {
        return;
      }
      const payload = scoreMatchSchema.parse(req.body);
      const result = await scoreMatchWithGemini(
        payload.lost as Pick<
          ItemRecord,
          'title' | 'category' | 'description' | 'distinctiveTraits' | 'locationArea' | 'eventTime' | 'extractedAttributes'
        >,
        payload.found as Pick<
          ItemRecord,
          'title' | 'category' | 'description' | 'distinctiveTraits' | 'locationArea' | 'eventTime' | 'extractedAttributes'
        >
      );
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  router.post('/ai/investigate', auth, async (req, res) => {
    try {
      if (!enforceRateLimit(aiRateLimiter, req.user!.uid, res, 'Too many AI requests. Please wait a minute.')) {
        return;
      }
      const payload = scoreMatchSchema.parse(req.body);
      const report = await runInvestigationAgent(
        payload.lost as Pick<
          ItemRecord,
          'title' | 'category' | 'description' | 'distinctiveTraits' | 'locationArea' | 'eventTime' | 'extractedAttributes'
        >,
        {
          ...(payload.found as Pick<
            ItemRecord,
            'title' | 'category' | 'description' | 'distinctiveTraits' | 'locationArea' | 'eventTime' | 'extractedAttributes'
          >),
          hasPrivateClue: Boolean(payload.found.hasPrivateClue),
        }
      );
      res.json({ investigation: report });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  router.post('/ai/verification-questions', auth, async (req, res) => {
    try {
      if (!enforceRateLimit(aiRateLimiter, req.user!.uid, res, 'Too many AI requests. Please wait a minute.')) {
        return;
      }
      const payload = verificationQuestionsSchema.parse(req.body);
      const result = await generateLeakCheckedQuestions(payload);
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  router.post('/ai/evaluate-answers', auth, async (req, res) => {
    try {
      if (!enforceRateLimit(aiRateLimiter, req.user!.uid, res, 'Too many AI requests. Please wait a minute.')) {
        return;
      }
      const payload = evaluateAnswersSchema.parse(req.body);
      const result = await summarizeAnswersForHumanReviewer(payload);
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // Secure One-Time Handover Codes (Owner-Only Issue, Finder / HubStaff Verify)
  // ---------------------------------------------------------------------------
  router.post('/handover/issue', auth, async (req, res) => {
    try {
      if (!enforceRateLimit(handoverRateLimiter, req.user!.uid, res, 'Too many requests. Please wait a minute.')) {
        return;
      }

      const { recoveryRecordId } = issueHandoverSchema.parse(req.body);
      const idToken = extractBearerToken(req);

      const record = await fetchAuthoritativeRecoveryRecord(recoveryRecordId, idToken);
      if (!record) {
        res.status(404).json({
          error: 'RECORD_NOT_FOUND',
          message: 'Handover record not found or you are not authorized to access it.',
        });
        return;
      }

      if (record.claimantId !== req.user!.uid) {
        res.status(403).json({
          error: 'OWNER_ONLY',
          message: 'Only the verified item owner can generate or view the one-time handover code.',
        });
        return;
      }

      if (record.status === 'recovered' || record.status === 'cancelled') {
        res.status(409).json({
          error: 'HANDOVER_CLOSED',
          message: 'This handover is already finalized and cannot issue a new code.',
        });
        return;
      }

      const issued = handoverCodeService.issueCode({
        recoveryRecordId: record.id,
        claimId: record.claimId,
        ownerUid: record.claimantId,
        finderUid: record.finderId,
        requesterUid: req.user!.uid,
      });

      res.json({
        code: issued.formattedCode,
        expiresAt: issued.expiresAt,
        ttlSeconds: issued.ttlSeconds,
        qrPayload: issued.qrPayload,
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  router.post('/handover/verify', auth, async (req, res) => {
    try {
      if (
        !enforceRateLimit(
          handoverRateLimiter,
          req.user!.uid,
          res,
          'Too many verification attempts. Please wait a minute.'
        )
      ) {
        return;
      }

      const { recoveryRecordId, code } = verifyHandoverSchema.parse(req.body);
      const idToken = extractBearerToken(req);

      const record = await fetchAuthoritativeRecoveryRecord(recoveryRecordId, idToken);
      if (!record) {
        res.status(404).json({
          error: 'RECORD_NOT_FOUND',
          message: 'Handover record not found or you are not authorized to verify it.',
        });
        return;
      }

      if (record.status === 'recovered' || record.status === 'cancelled') {
        res.status(409).json({
          error: 'HANDOVER_CLOSED',
          message: 'This handover has already been completed or cancelled.',
        });
        return;
      }

      const isHubStaff = await checkCallerIsHubStaff(req.user!.uid, req.user!.email, idToken);

      const result = handoverCodeService.verifyCode({
        recoveryRecordId: record.id,
        rawInput: code,
        verifierUid: req.user!.uid,
        isVerifierHubStaff: isHubStaff,
      });

      if (!result.ok) {
        const status =
          result.error === 'UNAUTHORIZED_VERIFIER' || result.error === 'SELF_VERIFICATION_FORBIDDEN'
            ? 403
            : result.error === 'CODE_LOCKED'
              ? 429
              : result.error === 'CODE_EXPIRED' || result.error === 'CODE_ALREADY_USED'
                ? 410
                : 400;
        res.status(status).json({
          error: result.error,
          message: result.message,
          attemptsRemaining: result.attemptsRemaining,
        });
        return;
      }

      res.json({
        verified: true,
        verifiedAt: result.verifiedAt,
        verifiedBy: result.verifiedBy,
        verificationProof: result.verificationProof,
      });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  // Catch-all for unknown /api/* routes so they return JSON 404 instead of SPA HTML
  router.use((_req, res) => {
    res.status(404).json({
      error: 'NOT_FOUND',
      message: 'API endpoint not found.',
    });
  });

  return router;
}

export default createApiRouter();
