import { auth } from './firebase';
import type {
  ExtractedAttributes,
  InvestigationReport,
  ItemCategory,
  ItemRecord,
  VerificationQuestion,
} from '../types/findora';

import { AppError, type ErrorCategory } from './errors';

export interface ServiceHealth {
  ok: boolean;
  geminiConfigured: boolean;
  mapsConfigured: boolean;
  mapsMapIdConfigured?: boolean;
  fcmConfigured: boolean;
}

function categoryForHttpStatus(status: number): ErrorCategory {
  if (status === 401) return 'authentication';
  if (status === 403) return 'authorization';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limit';
  if (status >= 400 && status < 500) return 'validation';
  if (status === 503) return 'ai_service';
  return 'internal';
}

/**
 * Typed HTTP client error returned by authenticated backend API calls.
 */
export class ApiClientError extends AppError {
  public readonly status: number;

  constructor(code: string, message: string, status: number) {
    super({
      code,
      category: categoryForHttpStatus(status),
      message,
      userMessage: message,
      statusCode: status,
      retryable: status === 429 || status >= 500,
    });
    this.name = 'ApiClientError';
    this.status = status;
  }
}

// Deduplicate identical in-flight POST requests
const inFlightRequests = new Map<string, Promise<unknown>>();

const DEFAULT_AI_TIMEOUT_MS = 30_000;
const DEFAULT_STANDARD_TIMEOUT_MS = 15_000;

async function authenticatedPost<T>(
  endpoint: string,
  body: Record<string, unknown>,
  dedupeKey?: string,
  timeoutMs: number = endpoint.startsWith('/api/ai/')
    ? DEFAULT_AI_TIMEOUT_MS
    : DEFAULT_STANDARD_TIMEOUT_MS
): Promise<T> {
  const key = dedupeKey ?? `${endpoint}::${JSON.stringify(body)}`;
  const existing = inFlightRequests.get(key);
  if (existing) {
    return existing as Promise<T>;
  }

  const promise = (async () => {
    const user = auth.currentUser;
    if (!user) {
      throw new ApiClientError('UNAUTHORIZED', 'Please sign in with Google to continue.', 401);
    }
    const token = await user.getIdToken();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ApiClientError(
          'REQUEST_TIMEOUT',
          'The request timed out. Please check your connection and retry.',
          504
        );
      }
      throw new ApiClientError(
        'NETWORK_ERROR',
        'Unable to reach the FINDORA server. Check your internet connection and retry.',
        503
      );
    } finally {
      clearTimeout(timer);
    }

    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
    };

    if (!res.ok) {
      throw new ApiClientError(
        data.error || 'REQUEST_FAILED',
        data.message || `Request failed with status ${res.status}`,
        res.status
      );
    }
    return data as T;
  })().finally(() => {
    inFlightRequests.delete(key);
  });

  inFlightRequests.set(key, promise);
  return promise;
}

export async function fetchServiceHealth(timeoutMs = 10_000): Promise<ServiceHealth> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/health', { signal: controller.signal });
    if (!res.ok) {
      return { ok: false, geminiConfigured: false, mapsConfigured: false, fcmConfigured: false };
    }
    return (await res.json()) as ServiceHealth;
  } catch {
    return { ok: false, geminiConfigured: false, mapsConfigured: false, fcmConfigured: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function apiExtractAttributes(payload: {
  type: 'lost' | 'found';
  title: string;
  category: ItemCategory;
  description: string;
  distinctiveTraits: string;
  sourceLanguage?: 'en' | 'hi' | 'te';
  imageBase64?: string;
  imageMimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
}): Promise<ExtractedAttributes> {
  const data = await authenticatedPost<{ attributes: ExtractedAttributes }>(
    '/api/ai/extract-attributes',
    payload
  );
  return data.attributes;
}

function pickPublicSummary(item: ItemRecord) {
  return {
    title: item.title,
    category: item.category,
    description: item.description,
    distinctiveTraits: item.distinctiveTraits,
    locationArea: item.locationArea,
    eventTime: item.eventTime,
    hasPrivateClue: item.hasPrivateClue,
    extractedAttributes: item.extractedAttributes,
  };
}

export async function apiScoreMatch(
  lost: ItemRecord,
  found: ItemRecord
): Promise<{ reasoningScore: number; explanation: string }> {
  return authenticatedPost<{ reasoningScore: number; explanation: string }>(
    '/api/ai/score-match',
    {
      lost: pickPublicSummary(lost),
      found: pickPublicSummary(found),
    },
    `score::${lost.id}::${found.id}`
  );
}

export async function apiInvestigateMatch(
  lost: ItemRecord,
  found: ItemRecord
): Promise<InvestigationReport> {
  const data = await authenticatedPost<{ investigation: InvestigationReport }>(
    '/api/ai/investigate',
    {
      lost: pickPublicSummary(lost),
      found: pickPublicSummary(found),
    },
    `investigate::${lost.id}::${found.id}`
  );
  return data.investigation;
}

export async function apiGenerateVerificationQuestions(payload: {
  itemTitle: string;
  category: ItemCategory;
  publicDescription: string;
  distinctiveTraits: string;
  privateClue?: string;
  privateNotes?: string;
}): Promise<{ questions: VerificationQuestion[]; regenerationAttempts: number }> {
  return authenticatedPost<{ questions: VerificationQuestion[]; regenerationAttempts: number }>(
    '/api/ai/verification-questions',
    payload
  );
}

export async function apiEvaluateAnswers(payload: {
  itemTitle: string;
  questions: VerificationQuestion[];
  answers: string[];
  privateClue?: string;
}): Promise<{ advisorySummary: string; injectionWarning: boolean }> {
  return authenticatedPost<{ advisorySummary: string; injectionWarning: boolean }>(
    '/api/ai/evaluate-answers',
    payload
  );
}

export async function apiIssueHandoverCode(recoveryRecordId: string): Promise<{
  code: string;
  expiresAt: number;
  ttlSeconds: number;
  qrPayload: string;
}> {
  return authenticatedPost(
    '/api/handover/issue',
    { recoveryRecordId },
    `handover-issue::${recoveryRecordId}::${Date.now()}`
  );
}

export async function apiVerifyHandoverCode(
  recoveryRecordId: string,
  code: string
): Promise<{
  verified: boolean;
  verifiedAt: string;
  verifiedBy: string;
  verificationProof: string;
}> {
  return authenticatedPost(
    '/api/handover/verify',
    { recoveryRecordId, code },
    `handover-verify::${recoveryRecordId}::${Date.now()}`
  );
}
