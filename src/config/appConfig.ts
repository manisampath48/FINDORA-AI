import type { MatchWeights } from '../types/findora';

/**
 * Shared Firestore query pagination and batch limits across client data modules.
 */
export const PAGINATION_LIMITS = {
  USER_ITEMS_DEFAULT: 20,
  NEARBY_OPEN_REPORTS: 30,
  SEARCH_OWN_ITEMS: 50,
  SEARCH_OPEN_ITEMS: 60,
  CANDIDATE_POOL_QUERY: 60,
  USER_MATCHES: 30,
  USER_CLAIMS_PER_ROLE: 30,
  USER_NOTIFICATIONS: 40,
  ACTIVE_HUBS: 50,
  HUB_STAFF_RECOVERY_RECORDS: 40,
  USER_RECOVERY_RECORDS_PER_ROLE: 30,
} as const;

/**
 * Deterministic matching engine weights, spatial/temporal windows, and thresholds.
 */
export const MATCHING_CONFIG = {
  CANDIDATE_LIMIT: 20,
  MAX_GEMINI_CANDIDATES_PER_SCAN: 6,
  DEFAULT_RADIUS_KM: 25,
  DEFAULT_TIME_WINDOW_DAYS: 30,
  SCORE_THRESHOLD: 35,
  DEFAULT_WEIGHTS: {
    similarity: 0.4,
    reasoning: 0.3,
    distance: 0.15,
    time: 0.15,
  } satisfies MatchWeights,
} as const;

/**
 * Ownership verification and chain-of-custody audit trail constraints.
 */
export const VERIFICATION_CONFIG = {
  QUESTION_COUNT: 3,
  MAX_ATTEMPTS: 3,
  CLAIM_HISTORY_LIMIT: 15,
  RECOVERY_AUDIT_TRAIL_LIMIT: 20,
} as const;

/**
 * In-app notification deduplication and cooldown settings.
 */
export const NOTIFICATION_CONFIG = {
  COOLDOWN_MS: 10 * 60 * 1000,
} as const;

/**
 * Server-side per-user sliding-window rate limits for protected API groups.
 */
export const RATE_LIMIT_CONFIG = {
  AI_MAX_REQUESTS: 30,
  HANDOVER_MAX_REQUESTS: 20,
  WINDOW_MS: 60_000,
  MAX_TRACKED_USERS: 5_000,
} as const;

/**
 * Server-side Gemini model, response cache, and retry configuration.
 */
export const GEMINI_CONFIG = {
  MODEL: 'gemini-4-hydrogen',
  CACHE_TTL_MS: 15 * 60 * 1000,
  CACHE_MAX_ENTRIES: 200,
  MAX_JSON_RETRIES: 2,
} as const;

/**
 * One-time cryptographic handover code lifetime and brute-force lockout settings.
 */
export const HANDOVER_CONFIG = {
  CODE_LENGTH: 6,
  TTL_MS: 15 * 60 * 1000,
  MAX_FAILED_ATTEMPTS: 5,
} as const;

/**
 * Client-side photo compression and Firestore-only media constraints.
 */
export const MEDIA_CONFIG = {
  MAX_RAW_FILE_BYTES: 5 * 1024 * 1024,
  TARGET_ENCODED_BYTES: 200 * 1024,
  MAX_ENCODED_CHARS: 500 * 1024,
  MAX_DIMENSION_PX: 1024,
  ALLOWED_MIME_TYPES: ['image/jpeg', 'image/png', 'image/webp'] as const,
} as const;

/**
 * Shared domain status groupings used in queries and state guards.
 */
export const STATUS_GROUPS = {
  ACTIVE_ITEM_STATUSES: ['open', 'matched', 'claim_pending'] as const,
  FINAL_CLAIM_STATUSES: ['approved', 'rejected'] as const,
  FINAL_RECOVERY_STATUSES: ['recovered', 'cancelled'] as const,
} as const;

/**
 * Reusable, user-safe application error messages.
 */
export const ERROR_MESSAGES = {
  AUTH_REQUIRED: 'You must be signed in with Google to continue.',
  REPORT_AUTH_REQUIRED: 'You must be signed in with Google to submit a lost or found item report.',
  MEDIA_VALIDATION_FAILED:
    'Photograph does not meet the 500 KB encoded size or format requirement.',
  CLAIM_LOST_REPORTER_ONLY:
    'Only the reporter of the lost item can initiate an ownership claim on this match.',
  CLAIM_CLAIMANT_ONLY: 'Only the claimant can submit answers for this claim.',
  CLAIM_LOCKED: 'This verification claim is locked after reaching the maximum 3 attempts.',
  CLAIM_FINALIZED: 'This claim has already been finalized by the reporter.',
  CLAIM_FINDER_ONLY: 'Only the original found-item reporter can approve or reject this claim.',
  RECOVERY_REQUIRES_APPROVED_CLAIM:
    'A Recovery Hub handover can only be scheduled after the ownership claim is approved.',
  RECOVERY_HUB_STAFF_RECEIPT_ONLY: 'Only Recovery Hub staff can confirm item receipt.',
  RECOVERY_HUB_STAFF_RELEASE_ONLY: 'Only Recovery Hub staff can confirm item release.',
  RECOVERY_OWNER_ONLY: 'Only the verified owner (claimant) can confirm final item recovery.',
  HANDOVER_NO_SELF_VERIFY:
    'Owners cannot self-verify their own handover code. Share it with the finder or hub staff.',
  HANDOVER_VERIFIER_ONLY:
    'Only the finder or authorized Recovery Hub staff can verify the handover code.',
} as const;
