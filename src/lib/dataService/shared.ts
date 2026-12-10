import { doc, getDoc, type QueryDocumentSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { handleFirestoreError, OperationType } from '../firestoreErrors';
import { AppError, type ErrorCategory } from '../errors';
import type { ItemRecord } from '../../types/findora';

/**
 * Progress stages emitted while submitting a lost or found item report.
 */
export type ItemSubmissionStage = 'analyzing_ai' | 'saving_firestore' | 'scanning_matches';

/**
 * Typed error codes raised during item report validation, media encoding, or persistence.
 */
export type ItemSubmissionErrorCode =
  'UNAUTHENTICATED' | 'INVALID_MEDIA' | 'MEDIA_TOO_LARGE' | 'FIRESTORE_WRITE_FAILED';

function submissionCategory(code: ItemSubmissionErrorCode): ErrorCategory {
  if (code === 'UNAUTHENTICATED') return 'authentication';
  if (code === 'INVALID_MEDIA' || code === 'MEDIA_TOO_LARGE') return 'media';
  return 'firestore';
}

function submissionStatusCode(code: ItemSubmissionErrorCode): number {
  if (code === 'UNAUTHENTICATED') return 401;
  if (code === 'INVALID_MEDIA' || code === 'MEDIA_TOO_LARGE') return 400;
  return 500;
}

/**
 * Domain error thrown during item report submission.
 * Extends {@link AppError} for consistent error handling across the UI.
 */
export class ItemSubmissionError extends AppError {
  public override readonly code: ItemSubmissionErrorCode;

  constructor(code: ItemSubmissionErrorCode, message: string) {
    super({
      code,
      category: submissionCategory(code),
      message,
      userMessage: message,
      statusCode: submissionStatusCode(code),
      retryable: code === 'FIRESTORE_WRITE_FAILED',
    });
    this.name = 'ItemSubmissionError';
    this.code = code;
  }
}

/**
 * Generates a collision-resistant prefixed identifier using `crypto.randomUUID`
 * when available, falling back to timestamp + base36 entropy.
 *
 * @param prefix - Short collection prefix (e.g., `itm`, `med`, `clm`, `hub`, `rec`).
 */
export function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

/**
 * Checks whether a Firestore error indicates a missing composite index
 * (`failed-precondition`), enabling client-side sort fallback on initial reads.
 *
 * @param err - Caught Firestore error value.
 */
export function isMissingIndexError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const msg = err instanceof Error ? err.message : String(err);
  return code === 'failed-precondition' || /requires an index|failed-precondition/i.test(msg);
}

/**
 * Normalizes Firestore Timestamp objects, serialized `{ seconds }` objects,
 * and ISO date strings into epoch milliseconds for deterministic sorting.
 *
 * @param value - Timestamp-like field value.
 */
export function toSortableMs(value: unknown): number {
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    const fn = (value as { toMillis?: () => number }).toMillis;
    if (typeof fn === 'function') return fn();
  }
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    const sec = Number((value as { seconds?: unknown }).seconds);
    return Number.isFinite(sec) ? sec * 1000 : 0;
  }
  return 0;
}

/**
 * Deduplicates multiple Firestore query snapshot document arrays by record `id`.
 *
 * @param docGroups - One or more arrays of Firestore query document snapshots.
 */
export function mergeDocsById<T extends { id: string }>(
  ...docGroups: ReadonlyArray<ReadonlyArray<QueryDocumentSnapshot>>
): T[] {
  const map = new Map<string, T>();
  for (const group of docGroups) {
    for (const snapshotDoc of group) {
      const data = snapshotDoc.data() as T;
      map.set(data.id, data);
    }
  }
  return Array.from(map.values());
}

/**
 * Fetches a single public item record by its Firestore document ID.
 * Shared across `items`, `matches`, and `claims` modules without circular imports.
 *
 * @param itemId - Target item document ID.
 * @returns The item record or `null` if it does not exist.
 */
export async function fetchItemById(itemId: string): Promise<ItemRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'items', itemId));
    return snap.exists() ? (snap.data() as ItemRecord) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `items/${itemId}`);
  }
}
