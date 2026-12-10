/**
 * Discriminated error categories used consistently across client and server layers.
 */
export type ErrorCategory =
  | 'authentication'
  | 'authorization'
  | 'validation'
  | 'not_found'
  | 'conflict'
  | 'rate_limit'
  | 'firestore'
  | 'ai_service'
  | 'media'
  | 'network'
  | 'internal';

export interface AppErrorOptions {
  code: string;
  category: ErrorCategory;
  message: string;
  userMessage?: string;
  statusCode?: number;
  retryable?: boolean;
  context?: Record<string, unknown>;
  cause?: unknown;
}

/**
 * Unified typed error hierarchy for FINDORA AI.
 * Separates internal diagnostic context from user-safe messages so backend
 * stack traces or sensitive metadata are never surfaced to end users.
 */
export class AppError extends Error {
  public readonly code: string;
  public readonly category: ErrorCategory;
  public readonly userMessage: string;
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly context?: Record<string, unknown>;
  public override readonly cause?: unknown;

  constructor(options: AppErrorOptions) {
    super(options.message);
    this.name = 'AppError';
    this.code = options.code;
    this.category = options.category;
    this.userMessage = options.userMessage ?? options.message;
    this.statusCode = options.statusCode ?? 500;
    this.retryable = options.retryable ?? false;
    this.context = options.context;
    this.cause = options.cause;
  }
}

/**
 * Type guard checking whether an unknown thrown value is an {@link AppError}.
 */
export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

/**
 * Extracts a safe, user-facing error message from any unknown error without
 * leaking raw JSON blobs, stack traces, or internal system paths.
 *
 * @param err - The caught unknown error.
 * @param fallback - Default user-safe message when no clean message is available.
 */
export function toUserSafeMessage(err: unknown, fallback: string): string {
  if (isAppError(err)) {
    return err.userMessage;
  }

  if (err instanceof Error) {
    const raw = err.message.trim();
    if (!raw) return fallback;

    // Parse structured FirestoreErrorInfo payloads thrown by handleFirestoreError
    if (raw.startsWith('{') && raw.endsWith('}')) {
      try {
        const parsed = JSON.parse(raw) as { error?: unknown };
        if (typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
          if (/permission|insufficient/i.test(parsed.error)) {
            return 'Permission denied while accessing Firestore. Verify your Google sign-in session and try again.';
          }
          if (/offline|unavailable|network/i.test(parsed.error)) {
            return 'Firestore is temporarily unreachable. Check your internet connection and retry.';
          }
          return fallback;
        }
        return fallback;
      } catch {
        return fallback;
      }
    }

    return raw;
  }

  return fallback;
}

/**
 * Normalizes any unknown thrown error into an {@link AppError}.
 *
 * @param err - Caught error value.
 * @param defaults - Default category/code/message used when wrapping non-AppError values.
 */
export function toAppError(
  err: unknown,
  defaults: {
    code: string;
    category: ErrorCategory;
    userMessage: string;
    statusCode?: number;
    retryable?: boolean;
  }
): AppError {
  if (isAppError(err)) {
    return err;
  }
  const message = err instanceof Error ? err.message : String(err);
  return new AppError({
    code: defaults.code,
    category: defaults.category,
    message,
    userMessage: defaults.userMessage,
    statusCode: defaults.statusCode ?? 500,
    retryable: defaults.retryable ?? false,
    cause: err,
  });
}

/**
 * Emits a structured warning log for recoverable non-fatal failures
 * (avoiding silent swallowed catches and unstructured console.log noise).
 *
 * @param scope - Logical subsystem identifier (e.g., `dataService.matches`).
 * @param err - Caught unknown error value.
 * @param metadata - Optional non-sensitive diagnostic fields.
 */
export function logStructuredWarning(
  scope: string,
  err: unknown,
  metadata?: Record<string, unknown>
): void {
  const errorDetail = isAppError(err)
    ? { code: err.code, category: err.category, message: err.message }
    : err instanceof Error
      ? { name: err.name, message: err.message }
      : { message: String(err) };

  console.warn(
    `[${scope}]`,
    JSON.stringify({
      level: 'warn',
      scope,
      error: errorDetail,
      ...(metadata ? { metadata } : {}),
    })
  );
}
