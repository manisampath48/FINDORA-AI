import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { ERROR_MESSAGES, PAGINATION_LIMITS, STATUS_GROUPS } from '../../config/appConfig';
import { auth, db } from '../firebase';
import { handleFirestoreError, OperationType } from '../firestoreErrors';
import { logStructuredWarning } from '../errors';
import { apiExtractAttributes } from '../apiClient';
import { emitAgentActivity } from '../agentBus';
import { DEFAULT_MATCH_WEIGHTS } from '../matching';
import {
  approximateCoordinate,
  LIMITS,
  reportItemFormSchema,
  sanitizeMediaFileName,
  sanitizeText,
  validateFirestoreMedia,
  type ReportItemFormValues,
} from '../validation';
import type { ItemMediaRecord, ItemRecord, PrivateItemDetails } from '../../types/findora';
import type { CompressedImageResult } from '../imageCompression';
import { runMatchingForItem } from './matches';
import {
  fetchItemById,
  generateId,
  isMissingIndexError,
  ItemSubmissionError,
  type ItemSubmissionStage,
  mergeDocsById,
  toSortableMs,
} from './shared';

export { fetchItemById };

interface PreparedMediaPayload {
  mediaId: string;
  mediaDoc: Omit<ItemMediaRecord, 'createdAt'> & {
    createdAt: ReturnType<typeof serverTimestamp>;
  };
  mediaPreviewUrl: string;
}

function prepareValidatedMedia(
  uid: string,
  compressedImage: CompressedImageResult
): PreparedMediaPayload {
  const cleanedData = compressedImage.imageData.trim();
  const safeFileName = sanitizeMediaFileName(compressedImage.fileName, compressedImage.mimeType);
  const encodedSize = cleanedData.length;

  const mediaCheck = validateFirestoreMedia({
    imageData: cleanedData,
    mimeType: compressedImage.mimeType,
    fileName: safeFileName,
    fileSize: encodedSize,
  });

  if (!mediaCheck.valid) {
    const isTooLarge = /500\s*KB|size|limit/i.test(mediaCheck.error || '');
    throw new ItemSubmissionError(
      isTooLarge ? 'MEDIA_TOO_LARGE' : 'INVALID_MEDIA',
      mediaCheck.error || ERROR_MESSAGES.MEDIA_VALIDATION_FAILED
    );
  }

  return {
    mediaId: generateId('med'),
    mediaDoc: {
      imageData: cleanedData,
      mimeType: compressedImage.mimeType,
      fileName: safeFileName,
      fileSize: encodedSize,
      userId: uid,
      createdAt: serverTimestamp(),
    },
    mediaPreviewUrl: `data:${compressedImage.mimeType};base64,${cleanedData}`,
  };
}

/**
 * Input parameters for submitting a new lost or found item report.
 */
export interface CreateItemReportParams {
  uid: string;
  reporterName: string;
  formValues: ReportItemFormValues;
  compressedImage?: CompressedImageResult | null;
  originalLanguage?: 'en' | 'hi' | 'te';
  onStageChange?: (stage: ItemSubmissionStage) => void;
}

/**
 * Result returned after persisting a new lost/found item report and running initial matching.
 */
export interface CreateItemReportResult {
  item: ItemRecord;
  matchesCreated: number;
  mediaPreviewUrl?: string;
  aiNote?: string;
}

/**
 * Validates form input and optional compressed image media, extracts structured
 * attributes server-side via Gemini, atomically writes public, private, and media
 * Firestore documents in a single batch, and triggers candidate matching.
 *
 * @param params - Reporter identity, validated form fields, optional compressed image, and stage callback.
 * @throws {@link ItemSubmissionError} on unauthenticated session or media validation failure.
 */
export async function createItemReport(
  params: CreateItemReportParams
): Promise<CreateItemReportResult> {
  const activeUid = auth.currentUser?.uid;
  if (!activeUid || activeUid !== params.uid) {
    throw new ItemSubmissionError('UNAUTHENTICATED', ERROR_MESSAGES.REPORT_AUTH_REQUIRED);
  }

  const validated = reportItemFormSchema.parse(params.formValues);
  const itemId = generateId('itm');
  const preparedMedia = params.compressedImage
    ? prepareValidatedMedia(params.uid, params.compressedImage)
    : null;

  params.onStageChange?.('analyzing_ai');
  emitAgentActivity('analyze', `Analyzing attributes for "${validated.title}"`);
  const extractedAttributes = await apiExtractAttributes({
    type: validated.type,
    title: validated.title,
    category: validated.category,
    description: validated.description,
    distinctiveTraits: validated.distinctiveTraits,
    sourceLanguage: params.originalLanguage,
    imageBase64: preparedMedia?.mediaDoc.imageData,
    imageMimeType: preparedMedia?.mediaDoc.mimeType,
  });

  const publicItem: Omit<ItemRecord, 'createdAt' | 'updatedAt'> & {
    createdAt: ReturnType<typeof serverTimestamp>;
    updatedAt: ReturnType<typeof serverTimestamp>;
  } = {
    id: itemId,
    type: validated.type,
    reporterId: params.uid,
    reporterName: sanitizeText(params.reporterName, LIMITS.NAME_MAX) || 'Verified User',
    title: sanitizeText(validated.title, LIMITS.TITLE_MAX),
    category: validated.category,
    description: sanitizeText(validated.description, LIMITS.DESCRIPTION_MAX),
    ...(params.originalLanguage ? { originalLanguage: params.originalLanguage } : {}),
    hasPhoto: Boolean(preparedMedia),
    ...(preparedMedia ? { mediaId: preparedMedia.mediaId } : {}),
    eventTime: validated.eventTime,
    locationArea: sanitizeText(validated.locationArea, LIMITS.LOCATION_MAX),
    approxLat: approximateCoordinate(validated.lat),
    approxLng: approximateCoordinate(validated.lng),
    ...(validated.placeId ? { placeId: sanitizeText(validated.placeId, 256) } : {}),
    distinctiveTraits: sanitizeText(validated.distinctiveTraits, LIMITS.TRAITS_MAX),
    extractedAttributes,
    hasPrivateClue: validated.hiddenDetail.trim().length > 0,
    status: 'open',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const privateDetails: Omit<PrivateItemDetails, 'createdAt' | 'updatedAt'> & {
    createdAt: ReturnType<typeof serverTimestamp>;
    updatedAt: ReturnType<typeof serverTimestamp>;
  } = {
    itemId,
    reporterId: params.uid,
    exactAddress: sanitizeText(
      validated.exactAddress || validated.locationArea,
      LIMITS.EXACT_ADDRESS_MAX
    ),
    exactLat: validated.lat,
    exactLng: validated.lng,
    hiddenDetail: sanitizeText(validated.hiddenDetail, LIMITS.HIDDEN_DETAIL_MAX),
    privateNotes: sanitizeText(validated.privateNotes, LIMITS.PRIVATE_NOTES_MAX),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    params.onStageChange?.('saving_firestore');
    const batch = writeBatch(db);
    batch.set(doc(db, 'items', itemId), publicItem);
    batch.set(doc(db, 'items', itemId, 'private', 'details'), privateDetails);
    if (preparedMedia) {
      batch.set(doc(db, 'items', itemId, 'media', preparedMedia.mediaId), preparedMedia.mediaDoc);
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `items/${itemId}`);
  }

  const savedItem: ItemRecord = {
    ...publicItem,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  params.onStageChange?.('scanning_matches');
  let matchesCreated = 0;
  let aiNote: string | undefined;
  try {
    matchesCreated = await runMatchingForItem(savedItem, DEFAULT_MATCH_WEIGHTS);
  } catch (err) {
    logStructuredWarning('dataService.items.postSaveMatchScan', err, { itemId });
    aiNote =
      'Your report was saved, but the initial match scan could not complete. Open My Reports and click "Scan Matches" to retry.';
  }
  return {
    item: savedItem,
    matchesCreated,
    mediaPreviewUrl: preparedMedia?.mediaPreviewUrl,
    ...(aiNote ? { aiNote } : {}),
  };
}

/**
 * Fetches paginated lost/found reports owned by a specific user ordered newest-first.
 * Falls back to an unindexed query + client sort if the composite index is not ready yet.
 *
 * @param uid - Authenticated user ID.
 * @param pageSize - Maximum items per page.
 * @param cursor - Optional Firestore document snapshot cursor from the previous page.
 */
export async function fetchUserItemsPaginated(
  uid: string,
  pageSize: number = PAGINATION_LIMITS.USER_ITEMS_DEFAULT,
  cursor?: QueryDocumentSnapshot
): Promise<{ items: ItemRecord[]; lastDoc: QueryDocumentSnapshot | null; hasMore: boolean }> {
  try {
    const constraints = [
      where('reporterId', '==', uid),
      orderBy('createdAt', 'desc'),
      orderBy(documentId(), 'desc'),
      limit(pageSize + 1),
    ];
    const q = cursor
      ? query(collection(db, 'items'), ...constraints, startAfter(cursor))
      : query(collection(db, 'items'), ...constraints);
    const snap = await getDocs(q);
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const lastDoc = docs.length > 0 ? (docs[docs.length - 1] ?? null) : null;
    return {
      items: docs.map((d) => d.data() as ItemRecord),
      lastDoc,
      hasMore,
    };
  } catch (err) {
    if (isMissingIndexError(err) && !cursor) {
      try {
        const fallbackSnap = await getDocs(
          query(collection(db, 'items'), where('reporterId', '==', uid), limit(pageSize))
        );
        const sorted = fallbackSnap.docs
          .map((d) => d.data() as ItemRecord)
          .sort((a, b) => toSortableMs(b.createdAt) - toSortableMs(a.createdAt));
        return {
          items: sorted,
          lastDoc: null,
          hasMore: false,
        };
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'items');
      }
    }
    handleFirestoreError(err, OperationType.LIST, 'items');
  }
}

/**
 * Fetches active public lost/found reports for nearby map and list discovery.
 *
 * @param maxResults - Maximum number of active reports to retrieve.
 */
export async function fetchNearbyOpenReports(
  maxResults: number = PAGINATION_LIMITS.NEARBY_OPEN_REPORTS
): Promise<ItemRecord[]> {
  try {
    const q = query(
      collection(db, 'items'),
      where('status', 'in', [...STATUS_GROUPS.ACTIVE_ITEM_STATUSES]),
      limit(maxResults)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ItemRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'items');
  }
}

/**
 * Fetches the deduplicated union of the user's own reports and active public reports
 * to power the global search modal.
 *
 * @param uid - Authenticated user ID.
 */
export async function fetchSearchableReports(uid: string): Promise<ItemRecord[]> {
  try {
    const [ownSnap, openSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'items'),
          where('reporterId', '==', uid),
          limit(PAGINATION_LIMITS.SEARCH_OWN_ITEMS)
        )
      ),
      getDocs(
        query(
          collection(db, 'items'),
          where('status', 'in', [...STATUS_GROUPS.ACTIVE_ITEM_STATUSES]),
          limit(PAGINATION_LIMITS.SEARCH_OPEN_ITEMS)
        )
      ),
    ]);
    return mergeDocsById<ItemRecord>(ownSnap.docs, openSnap.docs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'items');
  }
}

/**
 * Loads the protected `items/{itemId}/private/details` document (only permitted for
 * the original reporter or hub staff under Firestore Security Rules).
 *
 * @param itemId - Target item document ID.
 * @returns Private details or `null` when unavailable/unauthorized.
 */
export async function fetchPrivateItemDetails(itemId: string): Promise<PrivateItemDetails | null> {
  try {
    const snap = await getDoc(doc(db, 'items', itemId, 'private', 'details'));
    return snap.exists() ? (snap.data() as PrivateItemDetails) : null;
  } catch (err) {
    logStructuredWarning('dataService.items.fetchPrivateItemDetails', err, { itemId });
    return null;
  }
}

/**
 * Loads and validates a Firestore-stored compressed photograph from
 * `items/{itemId}/media/{mediaId}`, supporting legacy field names gracefully.
 *
 * @param itemId - Parent item document ID.
 * @param mediaId - Media document ID (defaults to `'primary'`).
 */
export async function fetchItemMedia(
  itemId: string,
  mediaId?: string
): Promise<ItemMediaRecord | null> {
  const targetMediaId = mediaId?.trim() || 'primary';
  try {
    const snap = await getDoc(doc(db, 'items', itemId, 'media', targetMediaId));
    if (!snap.exists()) return null;
    const raw = snap.data() as Record<string, unknown>;

    const imageData =
      typeof raw.imageData === 'string'
        ? raw.imageData
        : typeof raw.base64Data === 'string'
          ? raw.base64Data
          : '';
    const mimeType = typeof raw.mimeType === 'string' ? raw.mimeType : '';
    const fileName =
      typeof raw.fileName === 'string'
        ? raw.fileName
        : typeof raw.originalFileName === 'string'
          ? raw.originalFileName
          : 'item_photo.jpg';
    const fileSize =
      typeof raw.fileSize === 'number'
        ? raw.fileSize
        : typeof raw.sizeBytes === 'number'
          ? raw.sizeBytes
          : imageData.length;
    const userId =
      typeof raw.userId === 'string'
        ? raw.userId
        : typeof raw.reporterId === 'string'
          ? raw.reporterId
          : '';

    const check = validateFirestoreMedia({
      imageData,
      mimeType,
      fileName,
      fileSize,
    });
    if (!check.valid) return null;

    return {
      imageData: imageData.trim(),
      mimeType: mimeType as ItemMediaRecord['mimeType'],
      fileName,
      fileSize,
      userId,
      createdAt: raw.createdAt,
    };
  } catch (err) {
    logStructuredWarning('dataService.items.fetchItemMedia', err, {
      itemId,
      mediaId: targetMediaId,
    });
    return null;
  }
}

/**
 * Updates the lifecycle status of a lost/found item report.
 *
 * @param itemId - Target item document ID.
 * @param status - New item lifecycle status.
 */
export async function updateItemStatus(
  itemId: string,
  status: ItemRecord['status']
): Promise<void> {
  try {
    await updateDoc(doc(db, 'items', itemId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `items/${itemId}`);
  }
}
