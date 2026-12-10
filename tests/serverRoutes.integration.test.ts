import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/errors';
import { createFirebaseAuthMiddleware } from '../server/authMiddleware';
import { GeminiSetupError } from '../server/geminiCore';
import { UserRateLimiter } from '../server/apiSchemas';

const mockExtractItemAttributes = vi.fn();
const mockScoreMatchWithGemini = vi.fn();
const mockRunInvestigationAgent = vi.fn();
const mockGenerateLeakCheckedQuestions = vi.fn();
const mockSummarizeAnswersForHumanReviewer = vi.fn();
const mockIsGeminiConfigured = vi.fn(() => true);

vi.mock('../server/gemini.ts', async () => {
  const actualCore =
    await vi.importActual<typeof import('../server/geminiCore.ts')>('../server/geminiCore.ts');
  return {
    ...actualCore,
    extractItemAttributes: (...args: unknown[]) => mockExtractItemAttributes(...args),
    scoreMatchWithGemini: (...args: unknown[]) => mockScoreMatchWithGemini(...args),
    runInvestigationAgent: (...args: unknown[]) => mockRunInvestigationAgent(...args),
    generateLeakCheckedQuestions: (...args: unknown[]) => mockGenerateLeakCheckedQuestions(...args),
    summarizeAnswersForHumanReviewer: (...args: unknown[]) =>
      mockSummarizeAnswersForHumanReviewer(...args),
    isGeminiConfigured: () => mockIsGeminiConfigured(),
  };
});

const mockFetchAuthoritativeRecoveryRecord = vi.fn();
const mockCheckCallerIsHubStaff = vi.fn();

vi.mock('../server/handoverService.ts', async () => {
  const actual = await vi.importActual<typeof import('../server/handoverService.ts')>(
    '../server/handoverService.ts'
  );
  return {
    ...actual,
    fetchAuthoritativeRecoveryRecord: (...args: unknown[]) =>
      mockFetchAuthoritativeRecoveryRecord(...args),
    checkCallerIsHubStaff: (...args: unknown[]) => mockCheckCallerIsHubStaff(...args),
  };
});

import { createApiRouter } from '../server/routes';

const validItemSummary = {
  title: 'Sony WH-1000XM5 Headphones',
  category: 'electronics',
  description: 'Matte black over-ear wireless headphones in gray hard shell case.',
  distinctiveTraits: 'Small scuff near right earcup hinge',
  locationArea: 'Downtown Transit Station',
  eventTime: '2026-06-01T14:00:00.000Z',
  extractedAttributes: {
    category: 'electronics',
    colors: ['black'],
    brand: 'sony',
    shape: 'over-ear',
    materials: ['plastic'],
    marks: ['scuff'],
    keywords: ['headphones', 'wireless'],
    summary: 'Black Sony wireless headphones.',
    source: 'text-only',
    analyzedAt: '2026-06-01T14:05:00.000Z',
  },
};

function buildTestApp(options?: {
  projectId?: string | null;
  aiMaxRequests?: number;
  handoverMaxRequests?: number;
}) {
  const verifyToken = vi.fn(async (token: string) => {
    if (token === 'valid-owner-token') {
      return {
        sub: 'uid_owner_1',
        email: 'owner@example.com',
        email_verified: true,
        name: 'Owner One',
      };
    }
    if (token === 'valid-finder-token') {
      return {
        sub: 'uid_finder_1',
        email: 'finder@example.com',
        email_verified: true,
        name: 'Finder One',
      };
    }
    if (token === 'valid-staff-token') {
      return {
        sub: 'uid_staff_1',
        email: 'staff@hub.org',
        email_verified: true,
        name: 'Hub Staff',
      };
    }
    if (token === 'valid-stranger-token') {
      return {
        sub: 'uid_stranger_9',
        email: 'stranger@example.com',
        email_verified: true,
        name: 'Stranger',
      };
    }
    if (token === 'unverified-email-token') {
      return {
        sub: 'uid_unverified',
        email: 'unverified@example.com',
        email_verified: false,
        name: 'Unverified User',
      };
    }
    throw new Error('JWT signature invalid');
  });

  const authMiddleware = createFirebaseAuthMiddleware({
    projectId: options && 'projectId' in options ? options.projectId : 'findora-test-proj',
    verifyToken,
  });

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(
    '/api',
    createApiRouter({
      authMiddleware,
      aiRateLimiter: new UserRateLimiter(options?.aiMaxRequests ?? 30, 60_000),
      handoverRateLimiter: new UserRateLimiter(options?.handoverMaxRequests ?? 20, 60_000),
    })
  );
  return { app, verifyToken };
}

describe('Express API Routes — Supertest Integration Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsGeminiConfigured.mockReturnValue(true);
  });

  describe('Health check and unknown API routes', () => {
    it('GET /api/health returns service readiness without requiring authentication', async () => {
      const { app } = buildTestApp();
      const res = await request(app).get('/api/health');
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(typeof res.body.geminiConfigured).toBe('boolean');
      expect(typeof res.body.mapsConfigured).toBe('boolean');
    });

    it('returns JSON 404 for unknown /api/* paths instead of SPA HTML', async () => {
      const { app } = buildTestApp();
      const res = await request(app).get('/api/does-not-exist');
      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: 'NOT_FOUND',
        message: 'API endpoint not found.',
      });
    });
  });

  describe('Firebase ID token authentication middleware enforcement', () => {
    it('rejects missing Authorization header with 401 UNAUTHORIZED', async () => {
      const { app } = buildTestApp();
      const res = await request(app).post('/api/ai/extract-attributes').send({});
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });

    it('rejects empty or oversized Bearer tokens with 401 INVALID_TOKEN', async () => {
      const { app } = buildTestApp();
      const oversized = 'a'.repeat(9000);
      const res = await request(app)
        .post('/api/ai/extract-attributes')
        .set('Authorization', `Bearer ${oversized}`)
        .send({});
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('INVALID_TOKEN');
    });

    it('rejects invalid/expired JWT with 401 TOKEN_VERIFICATION_FAILED', async () => {
      const { app } = buildTestApp();
      const res = await request(app)
        .post('/api/ai/extract-attributes')
        .set('Authorization', 'Bearer bad-jwt')
        .send({});
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('TOKEN_VERIFICATION_FAILED');
    });

    it('rejects unverified Google accounts with 403 EMAIL_NOT_VERIFIED', async () => {
      const { app } = buildTestApp();
      const res = await request(app)
        .post('/api/ai/extract-attributes')
        .set('Authorization', 'Bearer unverified-email-token')
        .send({});
      expect(res.status).toBe(403);
      expect(res.body.error).toBe('EMAIL_NOT_VERIFIED');
    });

    it('returns 503 FIREBASE_SETUP_REQUIRED when server projectId is unconfigured', async () => {
      const { app } = buildTestApp({ projectId: null });
      const res = await request(app)
        .post('/api/ai/extract-attributes')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({});
      expect(res.status).toBe(503);
      expect(res.body.error).toBe('FIREBASE_SETUP_REQUIRED');
    });
  });

  describe('Protected AI endpoints — validation, success, error mapping, and rate limiting', () => {
    it('POST /api/ai/extract-attributes validates payload strictly and returns extracted attributes', async () => {
      const { app } = buildTestApp();
      mockExtractItemAttributes.mockResolvedValue(validItemSummary.extractedAttributes);

      // Invalid payload with unexpected field rejected by .strict()
      const badRes = await request(app)
        .post('/api/ai/extract-attributes')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({
          type: 'lost',
          title: 'X',
          category: 'electronics',
          description: 'short',
          injectedField: 'malicious',
        });
      expect(badRes.status).toBe(400);
      expect(badRes.body.error).toBe('VALIDATION_ERROR');

      // Valid payload succeeds
      const okRes = await request(app)
        .post('/api/ai/extract-attributes')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({
          type: 'lost',
          title: 'Sony WH-1000XM5 Headphones',
          category: 'electronics',
          description: 'Matte black over-ear wireless headphones in hard case.',
          distinctiveTraits: 'Small scuff on right hinge',
          sourceLanguage: 'en',
        });
      expect(okRes.status).toBe(200);
      expect(okRes.body.attributes.brand).toBe('sony');
      expect(mockExtractItemAttributes).toHaveBeenCalledTimes(1);
    });

    it('POST /api/ai/score-match returns score and maps Gemini/AppError/secret errors safely', async () => {
      const { app } = buildTestApp();

      mockScoreMatchWithGemini.mockResolvedValueOnce({
        reasoningScore: 88,
        explanation: 'Matching brand, color, and transit area.',
      });
      const okRes = await request(app)
        .post('/api/ai/score-match')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({ lost: validItemSummary, found: validItemSummary });
      expect(okRes.status).toBe(200);
      expect(okRes.body.reasoningScore).toBe(88);

      // Gemini quota error -> 429
      mockScoreMatchWithGemini.mockRejectedValueOnce(new Error('429 RESOURCE_EXHAUSTED'));
      const quotaRes = await request(app)
        .post('/api/ai/score-match')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({ lost: validItemSummary, found: validItemSummary });
      expect(quotaRes.status).toBe(429);
      expect(quotaRes.body.error).toBe('GEMINI_QUOTA_EXCEEDED');

      // Gemini invalid key -> 503
      mockScoreMatchWithGemini.mockRejectedValueOnce(new Error('403 API_KEY_INVALID'));
      const keyRes = await request(app)
        .post('/api/ai/score-match')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({ lost: validItemSummary, found: validItemSummary });
      expect(keyRes.status).toBe(503);
      expect(keyRes.body.error).toBe('GEMINI_AUTH_ERROR');

      // GeminiSetupError (AppError subclass) -> 503
      mockScoreMatchWithGemini.mockRejectedValueOnce(
        new GeminiSetupError('GEMINI_NOT_CONFIGURED', 'Missing Gemini key')
      );
      const setupRes = await request(app)
        .post('/api/ai/score-match')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({ lost: validItemSummary, found: validItemSummary });
      expect(setupRes.status).toBe(503);
      expect(setupRes.body.error).toBe('GEMINI_NOT_CONFIGURED');

      // Generic AppError honors its statusCode and userMessage
      mockScoreMatchWithGemini.mockRejectedValueOnce(
        new AppError({
          code: 'CUSTOM_CONFLICT',
          category: 'conflict',
          message: 'Internal conflict info',
          userMessage: 'Safe conflict message',
          statusCode: 409,
        })
      );
      const appErrRes = await request(app)
        .post('/api/ai/score-match')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({ lost: validItemSummary, found: validItemSummary });
      expect(appErrRes.status).toBe(409);
      expect(appErrRes.body).toEqual({
        error: 'CUSTOM_CONFLICT',
        message: 'Safe conflict message',
      });

      // Unexpected internal error never leaks secrets in response or console.error
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        mockScoreMatchWithGemini.mockRejectedValueOnce(
          new Error('Upstream crash with key AIzaSySecretValue12345678901234567890')
        );
        const crashRes = await request(app)
          .post('/api/ai/score-match')
          .set('Authorization', 'Bearer valid-owner-token')
          .send({ lost: validItemSummary, found: validItemSummary });
        expect(crashRes.status).toBe(500);
        expect(crashRes.body.error).toBe('INTERNAL_ERROR');
        expect(JSON.stringify(crashRes.body)).not.toContain('AIzaSy');
        const logged = errSpy.mock.calls.flat().join(' ');
        expect(logged).not.toContain('AIzaSySecretValue');
      } finally {
        errSpy.mockRestore();
      }
    });

    it('POST /api/ai/investigate, /verification-questions, and /evaluate-answers execute cleanly', async () => {
      const { app } = buildTestApp();
      mockRunInvestigationAgent.mockResolvedValue({
        matchingTraits: ['Black Sony headphones'],
        conflictingTraits: [],
        recommendation: 'proceed_to_verification',
        rationale: 'Consistent details across reports.',
        investigatedAt: '2026-06-01T15:00:00.000Z',
      });
      const invRes = await request(app)
        .post('/api/ai/investigate')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({ lost: validItemSummary, found: { ...validItemSummary, hasPrivateClue: true } });
      expect(invRes.status).toBe(200);
      expect(invRes.body.investigation.recommendation).toBe('proceed_to_verification');

      mockGenerateLeakCheckedQuestions.mockResolvedValue({
        questions: [
          { id: 'q1', topic: 'mark', prompt: 'Describe any mark inside the case.' },
          { id: 'q2', topic: 'pairing', prompt: 'What Bluetooth device name is configured?' },
          { id: 'q3', topic: 'accessories', prompt: 'What cable was packed inside?' },
        ],
        leakGuardPassed: true,
        usedSafeFallback: false,
      });
      const qRes = await request(app)
        .post('/api/ai/verification-questions')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({
          itemTitle: 'Sony Headphones',
          category: 'electronics',
          publicDescription: 'Black wireless headphones found at transit station.',
          distinctiveTraits: 'Small scuff',
        });
      expect(qRes.status).toBe(200);
      expect(qRes.body.questions).toHaveLength(3);

      mockSummarizeAnswersForHumanReviewer.mockResolvedValue({
        advisorySummary: 'Claimant gave specific device name and cable details.',
        keyObservations: ['Consistent pairing name'],
      });
      const evalRes = await request(app)
        .post('/api/ai/evaluate-answers')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({
          itemTitle: 'Sony Headphones',
          questions: [
            { id: 'q1', topic: 'mark', prompt: 'Describe any mark inside the case.' },
            { id: 'q2', topic: 'pairing', prompt: 'What Bluetooth device name is configured?' },
            { id: 'q3', topic: 'accessories', prompt: 'What cable was packed inside?' },
          ],
          answers: ['Red sticker', 'Asha-XM5', 'Braided USB-C'],
        });
      expect(evalRes.status).toBe(200);
      expect(evalRes.body.advisorySummary).toContain('specific device name');

      // Wrong answer count fails Zod validation
      const badEvalRes = await request(app)
        .post('/api/ai/evaluate-answers')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({
          itemTitle: 'Sony Headphones',
          questions: [{ id: 'q1', topic: 'mark', prompt: 'One question only.' }],
          answers: ['Only one'],
        });
      expect(badEvalRes.status).toBe(400);
    });

    it('enforces per-user rate limiting with 429 and Retry-After header', async () => {
      const { app } = buildTestApp({ aiMaxRequests: 1 });
      mockExtractItemAttributes.mockResolvedValue(validItemSummary.extractedAttributes);

      const first = await request(app)
        .post('/api/ai/extract-attributes')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({
          type: 'lost',
          title: 'Sony WH-1000XM5 Headphones',
          category: 'electronics',
          description: 'Matte black over-ear wireless headphones.',
        });
      expect(first.status).toBe(200);

      const second = await request(app)
        .post('/api/ai/extract-attributes')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({
          type: 'lost',
          title: 'Sony WH-1000XM5 Headphones',
          category: 'electronics',
          description: 'Matte black over-ear wireless headphones.',
        });
      expect(second.status).toBe(429);
      expect(second.body.error).toBe('RATE_LIMITED');
      expect(Number(second.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Protected Handover endpoints — ownership authorization, self-verification prevention, and replay protection', () => {
    const activeRecord = {
      id: 'rec_int_001',
      claimId: 'clm_int_001',
      claimantId: 'uid_owner_1',
      finderId: 'uid_finder_1',
      status: 'scheduled',
    };

    it('returns 404 when handover record is missing or inaccessible, 403 for non-owner issuer, and 409 for closed records', async () => {
      const { app } = buildTestApp();

      // Missing/inaccessible record -> 404
      mockFetchAuthoritativeRecoveryRecord.mockResolvedValueOnce(null);
      const missingRes = await request(app)
        .post('/api/handover/issue')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({ recoveryRecordId: 'rec_missing' });
      expect(missingRes.status).toBe(404);
      expect(missingRes.body.error).toBe('RECORD_NOT_FOUND');

      // Finder trying to issue owner's code -> 403 OWNER_ONLY
      mockFetchAuthoritativeRecoveryRecord.mockResolvedValueOnce(activeRecord);
      const nonOwnerRes = await request(app)
        .post('/api/handover/issue')
        .set('Authorization', 'Bearer valid-finder-token')
        .send({ recoveryRecordId: activeRecord.id });
      expect(nonOwnerRes.status).toBe(403);
      expect(nonOwnerRes.body.error).toBe('OWNER_ONLY');

      // Already recovered record -> 409 HANDOVER_CLOSED
      mockFetchAuthoritativeRecoveryRecord.mockResolvedValueOnce({
        ...activeRecord,
        status: 'recovered',
      });
      const closedRes = await request(app)
        .post('/api/handover/issue')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({ recoveryRecordId: activeRecord.id });
      expect(closedRes.status).toBe(409);
      expect(closedRes.body.error).toBe('HANDOVER_CLOSED');
    });

    it('completes full owner issue -> unauthorized rejection -> self-verify rejection -> finder verify -> replay rejection', async () => {
      const { app } = buildTestApp();
      const record = { ...activeRecord, id: 'rec_int_lifecycle_01' };

      // 1. Owner issues one-time code
      mockFetchAuthoritativeRecoveryRecord.mockResolvedValue(record);
      const issueRes = await request(app)
        .post('/api/handover/issue')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({ recoveryRecordId: record.id });
      expect(issueRes.status).toBe(200);
      expect(issueRes.body.code).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
      expect(issueRes.body.qrPayload).toContain(record.id);

      const issuedCode: string = issueRes.body.code;

      // 2. Owner attempting to self-verify -> 403 SELF_VERIFICATION_FORBIDDEN
      mockCheckCallerIsHubStaff.mockResolvedValue(false);
      const selfVerifyRes = await request(app)
        .post('/api/handover/verify')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({ recoveryRecordId: record.id, code: issuedCode });
      expect(selfVerifyRes.status).toBe(403);
      expect(selfVerifyRes.body.error).toBe('SELF_VERIFICATION_FORBIDDEN');

      // 3. Unauthorized stranger attempting to verify -> 403 UNAUTHORIZED_VERIFIER
      mockCheckCallerIsHubStaff.mockResolvedValue(false);
      const strangerRes = await request(app)
        .post('/api/handover/verify')
        .set('Authorization', 'Bearer valid-stranger-token')
        .send({ recoveryRecordId: record.id, code: issuedCode });
      expect(strangerRes.status).toBe(403);
      expect(strangerRes.body.error).toBe('UNAUTHORIZED_VERIFIER');

      // 4. Finder enters wrong code -> 400 CODE_MISMATCH
      const wrongRes = await request(app)
        .post('/api/handover/verify')
        .set('Authorization', 'Bearer valid-finder-token')
        .send({ recoveryRecordId: record.id, code: 'ZZZ-999' });
      expect(wrongRes.status).toBe(400);
      expect(wrongRes.body.error).toBe('CODE_MISMATCH');
      expect(wrongRes.body.attemptsRemaining).toBe(4);

      // 5. Finder enters valid code -> 200 with cryptographic proof
      const verifyRes = await request(app)
        .post('/api/handover/verify')
        .set('Authorization', 'Bearer valid-finder-token')
        .send({ recoveryRecordId: record.id, code: issuedCode });
      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.verified).toBe(true);
      expect(verifyRes.body.verifiedBy).toBe('uid_finder_1');
      expect(verifyRes.body.verificationProof).toMatch(/^v1\./);

      // 6. Replaying the same single-use code -> 410 CODE_ALREADY_USED
      const replayRes = await request(app)
        .post('/api/handover/verify')
        .set('Authorization', 'Bearer valid-finder-token')
        .send({ recoveryRecordId: record.id, code: issuedCode });
      expect(replayRes.status).toBe(410);
      expect(replayRes.body.error).toBe('CODE_ALREADY_USED');
    });

    it('permits authorized hub staff to verify a freshly issued code and blocks closed records or rate-limit abuse', async () => {
      const { app } = buildTestApp({ handoverMaxRequests: 10 });
      const record = { ...activeRecord, id: 'rec_int_staff_02' };

      mockFetchAuthoritativeRecoveryRecord.mockResolvedValue(record);
      const issueRes = await request(app)
        .post('/api/handover/issue')
        .set('Authorization', 'Bearer valid-owner-token')
        .send({ recoveryRecordId: record.id });
      expect(issueRes.status).toBe(200);

      // Hub staff verifies via full QR payload
      mockCheckCallerIsHubStaff.mockResolvedValueOnce(true);
      const staffRes = await request(app)
        .post('/api/handover/verify')
        .set('Authorization', 'Bearer valid-staff-token')
        .send({ recoveryRecordId: record.id, code: issueRes.body.qrPayload });
      expect(staffRes.status).toBe(200);
      expect(staffRes.body.verified).toBe(true);
      expect(staffRes.body.verifiedBy).toBe('uid_staff_1');

      // Closed record rejected on /verify -> 409
      mockFetchAuthoritativeRecoveryRecord.mockResolvedValueOnce({
        ...record,
        status: 'cancelled',
      });
      const closedVerify = await request(app)
        .post('/api/handover/verify')
        .set('Authorization', 'Bearer valid-finder-token')
        .send({ recoveryRecordId: record.id, code: 'ABC-234' });
      expect(closedVerify.status).toBe(409);
      expect(closedVerify.body.error).toBe('HANDOVER_CLOSED');

      // Invalid recoveryRecordId format rejected -> 400
      const badBody = await request(app)
        .post('/api/handover/verify')
        .set('Authorization', 'Bearer valid-finder-token')
        .send({ recoveryRecordId: '../etc/passwd', code: 'ABC-234' });
      expect(badBody.status).toBe(400);
      expect(badBody.body.error).toBe('VALIDATION_ERROR');
    });
  });
});
