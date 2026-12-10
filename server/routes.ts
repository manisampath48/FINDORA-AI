import {
  Router,
  type ErrorRequestHandler,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { z } from 'zod';
import { RATE_LIMIT_CONFIG } from '../src/config/appConfig.ts';
import { validateAppConfig } from '../src/lib/configValidation.ts';
import { isAppError } from '../src/lib/errors.ts';
import type { ItemRecord } from '../src/types/findora.ts';
import { type AuthenticatedUser, requireFirebaseAuth } from './authMiddleware.ts';
import {
  extractItemAttributes,
  generateLeakCheckedQuestions,
  isGeminiConfigured,
  runInvestigationAgent,
  scoreMatchWithGemini,
  summarizeAnswersForHumanReviewer,
} from './gemini.ts';
import {
  checkCallerIsHubStaff,
  fetchAuthoritativeRecoveryRecord,
  handoverCodeService,
} from './handoverService.ts';
import {
  evaluateAnswersSchema,
  extractSchema,
  issueHandoverSchema,
  redactSecrets,
  scoreMatchSchema,
  UserRateLimiter,
  verificationQuestionsSchema,
  verifyHandoverSchema,
  type RateLimitResult,
} from './apiSchemas.ts';

export {
  evaluateAnswersSchema,
  extractSchema,
  issueHandoverSchema,
  redactSecrets,
  scoreMatchSchema,
  UserRateLimiter,
  verificationQuestionsSchema,
  verifyHandoverSchema,
  type RateLimitResult,
};

type PublicItemSummary = Pick<
  ItemRecord,
  | 'title'
  | 'category'
  | 'description'
  | 'distinctiveTraits'
  | 'locationArea'
  | 'eventTime'
  | 'extractedAttributes'
>;

function handleApiError(res: Response, err: unknown): void {
  if (isAppError(err)) {
    res.status(err.statusCode).json({ error: err.code, message: err.userMessage });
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
  if (
    rawMsg.includes('403') ||
    rawMsg.includes('API_KEY_INVALID') ||
    rawMsg.includes('PERMISSION_DENIED')
  ) {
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

function requireAuthenticatedUser(req: Request, res: Response): AuthenticatedUser | null {
  if (!req.user) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Authentication required. Please sign in with Google.',
    });
    return null;
  }
  return req.user;
}

function enforceRateLimit(
  limiter: UserRateLimiter,
  uid: string,
  res: Response,
  message: string
): boolean {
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

/**
 * Express error-handling middleware that intercepts malformed JSON and oversized
 * request body errors from `express.json()` and returns safe, structured JSON
 * responses instead of Express's default HTML stack-trace page.
 */
export const jsonBodyErrorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  const bodyErr = err as { type?: string; status?: number; statusCode?: number };
  if (
    bodyErr?.type === 'entity.too.large' ||
    bodyErr?.status === 413 ||
    bodyErr?.statusCode === 413
  ) {
    res.status(413).json({
      error: 'PAYLOAD_TOO_LARGE',
      message: 'Request payload exceeds the 4 MB maximum size.',
    });
    return;
  }
  if (
    bodyErr?.type === 'entity.parse.failed' ||
    (err instanceof SyntaxError && (bodyErr?.status === 400 || bodyErr?.statusCode === 400))
  ) {
    res.status(400).json({
      error: 'INVALID_JSON',
      message: 'Malformed JSON request body.',
    });
    return;
  }
  next(err);
};

/**
 * Optional dependency injection overrides for constructing the Express API router in tests.
 */
export interface ApiRouterOptions {
  authMiddleware?: RequestHandler;
  aiRateLimiter?: UserRateLimiter;
  handoverRateLimiter?: UserRateLimiter;
}

/**
 * Creates the Express API router exposing `/health`, `/ai/*`, and `/handover/*` endpoints,
 * protected by Firebase ID token authentication, strict Zod validation, per-user rate limits,
 * and a final JSON `404` handler.
 *
 * @param options - Optional test overrides for auth middleware and rate limiters.
 */
export function createApiRouter(options: ApiRouterOptions = {}): Router {
  const router = Router();
  const auth = options.authMiddleware ?? requireFirebaseAuth;
  const aiRateLimiter =
    options.aiRateLimiter ??
    new UserRateLimiter(RATE_LIMIT_CONFIG.AI_MAX_REQUESTS, RATE_LIMIT_CONFIG.WINDOW_MS);
  const handoverRateLimiter =
    options.handoverRateLimiter ??
    new UserRateLimiter(RATE_LIMIT_CONFIG.HANDOVER_MAX_REQUESTS, RATE_LIMIT_CONFIG.WINDOW_MS);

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
      const user = requireAuthenticatedUser(req, res);
      if (!user) return;
      if (
        !enforceRateLimit(
          aiRateLimiter,
          user.uid,
          res,
          'Too many AI requests. Please wait a minute.'
        )
      ) {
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
      const user = requireAuthenticatedUser(req, res);
      if (!user) return;
      if (
        !enforceRateLimit(
          aiRateLimiter,
          user.uid,
          res,
          'Too many AI requests. Please wait a minute.'
        )
      ) {
        return;
      }
      const payload = scoreMatchSchema.parse(req.body);
      const result = await scoreMatchWithGemini(
        payload.lost as PublicItemSummary,
        payload.found as PublicItemSummary
      );
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  router.post('/ai/investigate', auth, async (req, res) => {
    try {
      const user = requireAuthenticatedUser(req, res);
      if (!user) return;
      if (
        !enforceRateLimit(
          aiRateLimiter,
          user.uid,
          res,
          'Too many AI requests. Please wait a minute.'
        )
      ) {
        return;
      }
      const payload = scoreMatchSchema.parse(req.body);
      const report = await runInvestigationAgent(payload.lost as PublicItemSummary, {
        ...(payload.found as PublicItemSummary),
        hasPrivateClue: Boolean(payload.found.hasPrivateClue),
      });
      res.json({ investigation: report });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  router.post('/ai/verification-questions', auth, async (req, res) => {
    try {
      const user = requireAuthenticatedUser(req, res);
      if (!user) return;
      if (
        !enforceRateLimit(
          aiRateLimiter,
          user.uid,
          res,
          'Too many AI requests. Please wait a minute.'
        )
      ) {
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
      const user = requireAuthenticatedUser(req, res);
      if (!user) return;
      if (
        !enforceRateLimit(
          aiRateLimiter,
          user.uid,
          res,
          'Too many AI requests. Please wait a minute.'
        )
      ) {
        return;
      }
      const payload = evaluateAnswersSchema.parse(req.body);
      const result = await summarizeAnswersForHumanReviewer(payload);
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  router.post('/handover/issue', auth, async (req, res) => {
    try {
      const user = requireAuthenticatedUser(req, res);
      if (!user) return;
      if (
        !enforceRateLimit(
          handoverRateLimiter,
          user.uid,
          res,
          'Too many requests. Please wait a minute.'
        )
      ) {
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

      if (record.claimantId !== user.uid) {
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
        requesterUid: user.uid,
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
      const user = requireAuthenticatedUser(req, res);
      if (!user) return;
      if (
        !enforceRateLimit(
          handoverRateLimiter,
          user.uid,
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

      const isHubStaff = await checkCallerIsHubStaff(user.uid, user.email, idToken);

      const result = handoverCodeService.verifyCode({
        recoveryRecordId: record.id,
        rawInput: code,
        verifierUid: user.uid,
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
