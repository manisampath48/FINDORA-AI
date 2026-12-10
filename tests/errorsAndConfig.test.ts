import { describe, expect, it, vi } from 'vitest';
import {
  ERROR_MESSAGES,
  GEMINI_CONFIG,
  HANDOVER_CONFIG,
  MATCHING_CONFIG,
  MEDIA_CONFIG,
  NOTIFICATION_CONFIG,
  PAGINATION_LIMITS,
  RATE_LIMIT_CONFIG,
  STATUS_GROUPS,
  VERIFICATION_CONFIG,
} from '../src/config/appConfig';
import {
  AppError,
  isAppError,
  logStructuredWarning,
  toAppError,
  toUserSafeMessage,
} from '../src/lib/errors';
import { ApiClientError } from '../src/lib/apiClient';
import { ItemSubmissionError } from '../src/lib/dataService/shared';
import { GeminiSetupError } from '../server/geminiCore';

describe('Centralized AppError hierarchy and error utilities', () => {
  it('constructs AppError with category, retryability, and user-safe message', () => {
    const err = new AppError({
      code: 'RATE_LIMITED',
      category: 'rate_limit',
      message: 'Internal quota exceeded for uid_123',
      userMessage: 'Too many requests. Please wait a moment.',
      statusCode: 429,
      retryable: true,
    });

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(AppError);
    expect(isAppError(err)).toBe(true);
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.category).toBe('rate_limit');
    expect(err.statusCode).toBe(429);
    expect(err.retryable).toBe(true);
    expect(toUserSafeMessage(err, 'Fallback')).toBe('Too many requests. Please wait a moment.');
  });

  it('preserves backward-compatible subclasses extending AppError', () => {
    const apiErr = new ApiClientError('SERVICE_UNAVAILABLE', 'Upstream timeout', 503);
    expect(isAppError(apiErr)).toBe(true);
    expect(apiErr.status).toBe(503);
    expect(apiErr.statusCode).toBe(503);
    expect(apiErr.retryable).toBe(true);
    expect(apiErr.category).toBe('ai_service');

    const authApiErr = new ApiClientError('UNAUTHORIZED', 'Token expired', 401);
    expect(authApiErr.category).toBe('authentication');
    expect(authApiErr.retryable).toBe(false);

    const submitErr = new ItemSubmissionError('MEDIA_TOO_LARGE', 'Image exceeds 500 KB.');
    expect(isAppError(submitErr)).toBe(true);
    expect(submitErr.code).toBe('MEDIA_TOO_LARGE');
    expect(submitErr.category).toBe('media');

    const geminiErr = new GeminiSetupError('GEMINI_NOT_CONFIGURED', 'GEMINI_API_KEY missing');
    expect(isAppError(geminiErr)).toBe(true);
    expect(geminiErr.code).toBe('GEMINI_NOT_CONFIGURED');
    expect(geminiErr.statusCode).toBe(503);
  });

  it('safely extracts user-facing messages from unknown values without crashing', () => {
    expect(toUserSafeMessage(new Error('Network offline'), 'Fallback')).toBe('Network offline');
    expect(toUserSafeMessage(new Error('   '), 'Fallback error')).toBe('Fallback error');
    expect(toUserSafeMessage('raw failure', 'Fallback error')).toBe('Fallback error');
    expect(toUserSafeMessage(null, 'Fallback error')).toBe('Fallback error');
    expect(
      toUserSafeMessage(
        new Error(JSON.stringify({ error: 'Missing or insufficient permissions.' })),
        'Fallback'
      )
    ).toContain('Permission denied');
    expect(isAppError({ code: 'FAKE' })).toBe(false);
  });

  it('wraps unknown exceptions into structured AppError via toAppError', () => {
    const existing = new AppError({
      code: 'VALIDATION_FAILED',
      category: 'validation',
      message: 'Bad input',
    });
    expect(
      toAppError(existing, {
        code: 'OTHER',
        category: 'internal',
        userMessage: 'Other',
      })
    ).toBe(existing);

    const wrappedFromError = toAppError(new Error('Socket reset'), {
      code: 'NET_FAIL',
      category: 'network',
      userMessage: 'Connection lost. Please retry.',
    });
    expect(wrappedFromError.code).toBe('NET_FAIL');
    expect(wrappedFromError.category).toBe('network');
    expect(wrappedFromError.userMessage).toBe('Connection lost. Please retry.');
    expect(wrappedFromError.cause).toBeInstanceOf(Error);

    const wrappedFromPrimitive = toAppError(404, {
      code: 'UNKNOWN_ERROR',
      category: 'internal',
      userMessage: 'Unexpected error',
    });
    expect(wrappedFromPrimitive.code).toBe('UNKNOWN_ERROR');
    expect(wrappedFromPrimitive.category).toBe('internal');
  });

  it('emits structured warnings via console.warn without throwing', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      logStructuredWarning('dataService.matches', new Error('503'), { itemId: 'itm_1' });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const [prefix, serialized] = warnSpy.mock.calls[0] ?? [];
      expect(prefix).toBe('[dataService.matches]');
      expect(JSON.parse(String(serialized))).toMatchObject({
        level: 'warn',
        scope: 'dataService.matches',
        error: { name: 'Error', message: '503' },
        metadata: { itemId: 'itm_1' },
      });
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe('Centralized appConfig invariants', () => {
  it('maintains matching weights summing to 1.0 and valid threshold bounds', () => {
    const { similarity, reasoning, distance, time } = MATCHING_CONFIG.DEFAULT_WEIGHTS;
    expect(similarity + reasoning + distance + time).toBeCloseTo(1.0, 5);
    expect(MATCHING_CONFIG.SCORE_THRESHOLD).toBeGreaterThan(0);
    expect(MATCHING_CONFIG.SCORE_THRESHOLD).toBeLessThan(100);
    expect(MATCHING_CONFIG.CANDIDATE_LIMIT).toBeGreaterThan(0);
    expect(MATCHING_CONFIG.MAX_GEMINI_CANDIDATES_PER_SCAN).toBeGreaterThan(0);
  });

  it('defines positive limits for pagination, verification, rate limits, handover, and media', () => {
    expect(PAGINATION_LIMITS.USER_ITEMS_DEFAULT).toBeGreaterThan(0);
    expect(VERIFICATION_CONFIG.QUESTION_COUNT).toBe(3);
    expect(VERIFICATION_CONFIG.MAX_ATTEMPTS).toBe(3);
    expect(NOTIFICATION_CONFIG.COOLDOWN_MS).toBe(10 * 60 * 1000);
    expect(RATE_LIMIT_CONFIG.AI_MAX_REQUESTS).toBe(30);
    expect(RATE_LIMIT_CONFIG.HANDOVER_MAX_REQUESTS).toBe(20);
    expect(GEMINI_CONFIG.MODEL).toBeTruthy();
    expect(HANDOVER_CONFIG.CODE_LENGTH).toBe(6);
    expect(MEDIA_CONFIG.MAX_ENCODED_CHARS).toBe(500 * 1024);
    expect(STATUS_GROUPS.ACTIVE_ITEM_STATUSES).toContain('open');
    expect(ERROR_MESSAGES.HANDOVER_NO_SELF_VERIFY).toContain('self-verify');
  });
});
