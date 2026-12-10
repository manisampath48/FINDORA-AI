import { ItemSubmissionError, type ItemSubmissionStage } from '../../lib/dataService';
import { isAppError } from '../../lib/errors';

/**
 * Normalized submission error displayed in the ReportItemPage alert banner.
 */
export interface ParsedSubmitError {
  message: string;
  code?: string;
  canRetry: boolean;
}

/**
 * Formats the current local time as an HTML `datetime-local` input value (`YYYY-MM-DDTHH:mm`).
 */
export function defaultDateTimeLocal(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  const local = new Date(now.getTime() - offset * 60_000);
  return local.toISOString().slice(0, 16);
}

/**
 * Maps the active report submission stage and photo state to an accessible live status message.
 */
export function getStageLabel(
  submitting: boolean,
  stage: ItemSubmissionStage | null,
  hasImage: boolean
): string {
  if (!submitting) {
    return 'Gemini attribute extraction runs securely on the server; reports and compressed photos save atomically to Firestore.';
  }
  switch (stage) {
    case 'analyzing_ai':
      return hasImage
        ? 'Running multimodal Gemini visual & text extraction...'
        : 'Running text-only Gemini attribute extraction...';
    case 'saving_firestore':
      return hasImage
        ? 'Saving item report and compressed photograph to Firestore...'
        : 'Saving item report to Firestore...';
    case 'scanning_matches':
      return 'Scanning opposite-type listings for potential matches...';
    default:
      return 'Processing report...';
  }
}

/**
 * Translates submission errors (Firestore JSON payloads, {@link ItemSubmissionError},
 * {@link AppError}, or generic errors) into a user-safe {@link ParsedSubmitError}.
 *
 * @param err - Caught error from `createItemReport`.
 */
export function parseSubmitError(err: unknown): ParsedSubmitError {
  if (err instanceof ItemSubmissionError) {
    return {
      message: err.userMessage,
      code: err.code,
      canRetry: err.code !== 'UNAUTHENTICATED',
    };
  }

  if (isAppError(err)) {
    return {
      message: err.userMessage,
      code: err.code,
      canRetry: err.retryable || err.category !== 'authentication',
    };
  }

  if (err instanceof Error) {
    if (err.message.startsWith('{') && err.message.includes('"operationType"')) {
      try {
        const parsed = JSON.parse(err.message) as { error?: string };
        const raw = parsed.error || 'Permission denied or network failure.';
        if (
          raw.toLowerCase().includes('permission') ||
          raw.toLowerCase().includes('insufficient')
        ) {
          return {
            message:
              'Firestore permission denied while saving your item report. Ensure you are signed in with a verified Google account and retry.',
            code: 'firestore/permission-denied',
            canRetry: true,
          };
        }
        return {
          message: `Firestore submission failed (${raw}). No partial records were saved.`,
          code: 'firestore/write-failed',
          canRetry: true,
        };
      } catch {
        return {
          message: 'Failed to submit item report. Please verify inputs and retry.',
          canRetry: true,
        };
      }
    }

    return {
      message: err.message,
      canRetry: true,
    };
  }

  return {
    message: 'Failed to submit item report. Please verify inputs and retry.',
    canRetry: true,
  };
}
