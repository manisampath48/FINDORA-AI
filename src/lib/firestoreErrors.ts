import { auth } from './firebase';

/**
 * Standardized Firestore operation types captured in diagnostic error payloads.
 */
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

/**
 * Structured Firestore error context serialized for diagnostics.
 */
export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

/**
 * Builds the console diagnostic payload for Firestore failures.
 * In production builds, user identifiers and email addresses are omitted from
 * browser console output to avoid exposing PII in DevTools or client log collectors.
 */
export function formatFirestoreConsoleDiagnostic(
  errInfo: FirestoreErrorInfo,
  isDev: boolean
): Record<string, unknown> {
  if (isDev) {
    return errInfo as unknown as Record<string, unknown>;
  }
  return {
    error: errInfo.error,
    operationType: errInfo.operationType,
    path: errInfo.path,
    authenticated: Boolean(errInfo.authInfo.userId),
    emailVerified: Boolean(errInfo.authInfo.emailVerified),
  };
}

/**
 * Logs structured Firestore operation diagnostics and rethrows a serialized
 * {@link FirestoreErrorInfo} error payload for consistent upper-layer handling.
 *
 * @param error - Raw error thrown by the Firebase Firestore SDK.
 * @param operationType - Firestore operation category being executed.
 * @param path - Target Firestore document or collection path.
 * @throws Always throws an `Error` containing serialized {@link FirestoreErrorInfo}.
 */
export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  const isDev = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
  console.error(
    'Firestore Error:',
    JSON.stringify(formatFirestoreConsoleDiagnostic(errInfo, isDev))
  );
  throw new Error(JSON.stringify(errInfo));
}
