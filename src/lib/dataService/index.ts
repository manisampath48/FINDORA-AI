/**
 * Modular Firestore and workflow data access barrel for FINDORA AI.
 * Preserves 100% backward-compatible imports for all pages, components, and tests.
 */

export {
  fetchItemById,
  generateId,
  isMissingIndexError,
  ItemSubmissionError,
  mergeDocsById,
  toSortableMs,
  type ItemSubmissionErrorCode,
  type ItemSubmissionStage,
} from './shared';

export {
  createItemReport,
  fetchItemMedia,
  fetchNearbyOpenReports,
  fetchPrivateItemDetails,
  fetchSearchableReports,
  fetchUserItemsPaginated,
  updateItemStatus,
  type CreateItemReportParams,
  type CreateItemReportResult,
} from './items';

export { fetchUserMatches, runMatchInvestigation, runMatchingForItem } from './matches';

export {
  fetchUserClaims,
  reviewClaimDecision,
  startOwnershipClaim,
  submitClaimAnswers,
} from './claims';

export {
  createDeduplicatedNotification,
  fetchUserNotifications,
  markNotificationRead,
  type CreateNotificationParams,
} from './notifications';

export {
  advanceRecoveryRecord,
  confirmRecoveryWithHandoverCode,
  createRecoveryHub,
  fetchActiveHubs,
  fetchRecoveryRecords,
  scheduleRecoveryHandover,
} from './recovery';
