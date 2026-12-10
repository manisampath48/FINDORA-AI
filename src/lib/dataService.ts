import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { handleFirestoreError, OperationType } from './firestoreErrors';
import {
  apiEvaluateAnswers,
  apiExtractAttributes,
  apiGenerateVerificationQuestions,
  apiInvestigateMatch,
  apiScoreMatch,
  apiVerifyHandoverCode,
} from './apiClient';
import { emitAgentActivity } from './agentBus';
import {
  buildGroundedMatchScore,
  CANDIDATE_LIMIT,
  DEFAULT_MATCH_WEIGHTS,
  filterCandidates,
  MATCH_SCORE_THRESHOLD,
} from './matching';
import {
  approximateCoordinate,
  buildMatchId,
  buildNotificationDedupeKey,
  LIMITS,
  neutralizeUntrustedAnswer,
  reportItemFormSchema,
  sanitizeMediaFileName,
  sanitizeText,
  validateFirestoreMedia,
  type ReportItemFormValues,
} from './validation';
import type {
  ClaimRecord,
  ItemMediaRecord,
  ItemRecord,
  MatchRecord,
  MatchWeights,
  NotificationEventType,
  NotificationRecord,
  PrivateItemDetails,
  RecoveryHub,
  RecoveryRecord,
  UserRole,
} from '../types/findora';
import type { CompressedImageResult } from './imageCompression';

const NOTIFICATION_COOLDOWN_MS = 10 * 60 * 1000; // 10 min cooldown per dedupeKey

export type ItemSubmissionStage =
  | 'analyzing_ai'
  | 'saving_firestore'
  | 'scanning_matches';

export type ItemSubmissionErrorCode =
  | 'UNAUTHENTICATED'
  | 'INVALID_MEDIA'
  | 'MEDIA_TOO_LARGE'
  | 'FIRESTORE_WRITE_FAILED';

export class ItemSubmissionError extends Error {
  public readonly code: ItemSubmissionErrorCode;

  constructor(code: ItemSubmissionErrorCode, message: string) {
    super(message);
    this.name = 'ItemSubmissionError';
    this.code = code;
  }
}

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function isMissingIndexError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const msg = err instanceof Error ? err.message : String(err);
  return (
    code === 'failed-precondition' ||
    /requires an index|failed-precondition/i.test(msg)
  );
}

function toSortableMs(value: unknown): number {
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

export async function createItemReport(params: {
  uid: string;
  reporterName: string;
  formValues: ReportItemFormValues;
  compressedImage?: CompressedImageResult | null;
  originalLanguage?: 'en' | 'hi' | 'te';
  onStageChange?: (stage: ItemSubmissionStage) => void;
}): Promise<{
  item: ItemRecord;
  matchesCreated: number;
  mediaPreviewUrl?: string;
  aiNote?: string;
}> {
  // 1. Enforce authenticated Google user session before touching Firestore or Gemini
  const activeUid = auth.currentUser?.uid;
  if (!activeUid || activeUid !== params.uid) {
    throw new ItemSubmissionError(
      'UNAUTHENTICATED',
      'You must be signed in with Google to submit a lost or found item report.'
    );
  }

  const validated = reportItemFormSchema.parse(params.formValues);
  const itemId = generateId('itm');

  // 2. Validate compressed media payload before saving (strict 500 KB max encoded limit)
  let mediaId: string | undefined;
  let mediaDoc:
    | (Omit<ItemMediaRecord, 'createdAt'> & {
        createdAt: ReturnType<typeof serverTimestamp>;
      })
    | null = null;
  let mediaPreviewUrl: string | undefined;

  if (params.compressedImage) {
    const cleanedData = params.compressedImage.imageData.trim();
    const safeFileName = sanitizeMediaFileName(
      params.compressedImage.fileName,
      params.compressedImage.mimeType
    );
    const encodedSize = cleanedData.length;

    const mediaCheck = validateFirestoreMedia({
      imageData: cleanedData,
      mimeType: params.compressedImage.mimeType,
      fileName: safeFileName,
      fileSize: encodedSize,
    });

    if (!mediaCheck.valid) {
      const isTooLarge = /500\s*KB|size|limit/i.test(mediaCheck.error || '');
      throw new ItemSubmissionError(
        isTooLarge ? 'MEDIA_TOO_LARGE' : 'INVALID_MEDIA',
        mediaCheck.error ||
          'Photograph does not meet the 500 KB encoded size or format requirement.'
      );
    }

    mediaId = generateId('med');
    mediaDoc = {
      imageData: cleanedData,
      mimeType: params.compressedImage.mimeType,
      fileName: safeFileName,
      fileSize: encodedSize,
      userId: params.uid,
      createdAt: serverTimestamp(),
    };
    mediaPreviewUrl = `data:${params.compressedImage.mimeType};base64,${cleanedData}`;
  }

  // 3. Server-side Gemini attribute extraction (multimodal if photo exists, text-only otherwise)
  params.onStageChange?.('analyzing_ai');
  emitAgentActivity('analyze', `Analyzing attributes for "${validated.title}"`);
  const extractedAttributes = await apiExtractAttributes({
    type: validated.type,
    title: validated.title,
    category: validated.category,
    description: validated.description,
    distinctiveTraits: validated.distinctiveTraits,
    sourceLanguage: params.originalLanguage,
    imageBase64: mediaDoc?.imageData,
    imageMimeType: mediaDoc?.mimeType,
  });

  // 4. Atomic Firestore batch write:
  //    - items/{itemId} (public listing without base64 blobs)
  //    - items/{itemId}/private/details (exact address & hidden verification clue)
  //    - items/{itemId}/media/{mediaId} (compressed Base64 photograph when attached)
  //    Writing in a single atomic batch prevents partial/inconsistent item records if any write fails.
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
    hasPhoto: Boolean(mediaDoc),
    ...(mediaId ? { mediaId } : {}),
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
    exactAddress: sanitizeText(validated.exactAddress || validated.locationArea, LIMITS.EXACT_ADDRESS_MAX),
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
    if (mediaDoc && mediaId) {
      batch.set(doc(db, 'items', itemId, 'media', mediaId), mediaDoc);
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

  // 5. Trigger candidate matching against opposite-type open items
  params.onStageChange?.('scanning_matches');
  const matchesCreated = await runMatchingForItem(savedItem, DEFAULT_MATCH_WEIGHTS);
  return {
    item: savedItem,
    matchesCreated,
    mediaPreviewUrl,
  };
}

export async function runMatchingForItem(
  sourceItem: ItemRecord,
  weights: MatchWeights = DEFAULT_MATCH_WEIGHTS
): Promise<number> {
  const oppositeType = sourceItem.type === 'lost' ? 'found' : 'lost';
  let candidatePool: ItemRecord[] = [];
  emitAgentActivity('retrieve', `Retrieving open ${oppositeType} reports for "${sourceItem.title}"`);

  try {
    const q = query(
      collection(db, 'items'),
      where('type', '==', oppositeType),
      where('status', 'in', ['open', 'matched', 'claim_pending']),
      limit(60)
    );
    const snap = await getDocs(q);
    candidatePool = snap.docs.map((d) => d.data() as ItemRecord);
  } catch (err) {
    if (isMissingIndexError(err)) {
      try {
        const fallbackQ = query(
          collection(db, 'items'),
          where('status', 'in', ['open', 'matched', 'claim_pending']),
          limit(60)
        );
        const snap = await getDocs(fallbackQ);
        candidatePool = snap.docs
          .map((d) => d.data() as ItemRecord)
          .filter((item) => item.type === oppositeType);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'items');
      }
    } else {
      handleFirestoreError(err, OperationType.LIST, 'items');
    }
  }

  emitAgentActivity('match', `Scoring ${candidatePool.length} candidate listing(s)`);

  const filtered = filterCandidates(sourceItem, candidatePool, {
    maxCandidates: CANDIDATE_LIMIT,
  });

  let createdCount = 0;
  // Evaluate top candidates (capped at 6 Gemini reasoning calls per submission for efficiency)
  const topCandidates = filtered.slice(0, 6);

  for (const candidate of topCandidates) {
    const lost = sourceItem.type === 'lost' ? sourceItem : candidate;
    const found = sourceItem.type === 'found' ? sourceItem : candidate;
    const matchId = buildMatchId(lost.id, found.id);

    // Check if match already exists to prevent duplicates
    try {
      const existingSnap = await getDoc(doc(db, 'matches', matchId));
      if (existingSnap.exists()) continue;
    } catch {
      // If permission check blocks non-existent doc check, continue to create
    }

    let geminiScore: number | null = null;
    let geminiExplanation: string | null = null;
    try {
      const reasoning = await apiScoreMatch(lost, found);
      geminiScore = reasoning.reasoningScore;
      geminiExplanation = reasoning.explanation;
    } catch (err) {
      console.warn('Gemini match scoring skipped for candidate:', err);
    }

    const result = buildGroundedMatchScore(lost, found, {
      geminiReasoningScore: geminiScore,
      geminiExplanation,
      weights,
    });

    if (result.score < MATCH_SCORE_THRESHOLD) continue;

    const matchDoc = {
      id: matchId,
      lostItemId: lost.id,
      foundItemId: found.id,
      lostItemTitle: lost.title,
      foundItemTitle: found.title,
      lostReporterId: lost.reporterId,
      foundReporterId: found.reporterId,
      participantIds: [lost.reporterId, found.reporterId],
      score: result.score,
      breakdown: result.breakdown,
      weights: result.weights,
      evidence: result.evidence,
      status: 'pending' as const,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, 'matches', matchId), matchDoc);
      createdCount += 1;

      // Deduplicated notifications for both lost & found reporters
      await createDeduplicatedNotification({
        userId: lost.reporterId,
        matchId,
        eventType: 'match_found',
        title: `Potential match (${result.score}%) for ${lost.title}`,
        body: result.evidence.explanation,
        linkPath: '/matches',
      });
      await createDeduplicatedNotification({
        userId: found.reporterId,
        matchId,
        eventType: 'match_found',
        title: `Potential match (${result.score}%) for ${found.title}`,
        body: result.evidence.explanation,
        linkPath: '/matches',
      });
    } catch (err) {
      console.warn('Match creation failed:', err);
    }
  }

  emitAgentActivity('match', `Completed matching scan (${createdCount} new candidate${createdCount === 1 ? '' : 's'})`, true);
  return createdCount;
}

export async function createDeduplicatedNotification(params: {
  userId: string;
  matchId: string;
  eventType: NotificationEventType;
  title: string;
  body: string;
  linkPath: string;
}): Promise<{ written: boolean; dedupeKey: string }> {
  const dedupeKey = buildNotificationDedupeKey(params.userId, params.matchId, params.eventType);
  const notifRef = doc(db, 'notifications', dedupeKey);
  const now = Date.now();

  try {
    const written = await runTransaction(db, async (tx) => {
      const snap = await tx.get(notifRef);
      if (snap.exists()) {
        const data = snap.data() as NotificationRecord;
        // Ignore duplicate within cooldown window (or exact repeat)
        if (typeof data.cooldownUntil === 'number' && data.cooldownUntil > now) {
          return false;
        }
        return false;
      }

      tx.set(notifRef, {
        id: dedupeKey,
        dedupeKey,
        userId: params.userId,
        matchId: params.matchId,
        eventType: params.eventType,
        title: sanitizeText(params.title, 160),
        body: sanitizeText(params.body, 500),
        linkPath: sanitizeText(params.linkPath, 200),
        read: false,
        cooldownUntil: now + NOTIFICATION_COOLDOWN_MS,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return true;
    });
    return { written, dedupeKey };
  } catch (err) {
    console.warn('Notification transaction skipped:', err);
    return { written: false, dedupeKey };
  }
}

export async function fetchUserItemsPaginated(
  uid: string,
  pageSize = 20,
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
    return {
      items: docs.map((d) => d.data() as ItemRecord),
      lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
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

export async function fetchNearbyOpenReports(maxResults = 30): Promise<ItemRecord[]> {
  try {
    const q = query(
      collection(db, 'items'),
      where('status', 'in', ['open', 'matched', 'claim_pending']),
      limit(maxResults)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ItemRecord);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'items');
  }
}

export async function fetchSearchableReports(uid: string): Promise<ItemRecord[]> {
  try {
    const [ownSnap, openSnap] = await Promise.all([
      getDocs(query(collection(db, 'items'), where('reporterId', '==', uid), limit(50))),
      getDocs(
        query(
          collection(db, 'items'),
          where('status', 'in', ['open', 'matched', 'claim_pending']),
          limit(60)
        )
      ),
    ]);
    const map = new Map<string, ItemRecord>();
    for (const d of [...ownSnap.docs, ...openSnap.docs]) {
      const data = d.data() as ItemRecord;
      map.set(data.id, data);
    }
    return Array.from(map.values());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'items');
  }
}

export async function fetchPrivateItemDetails(itemId: string): Promise<PrivateItemDetails | null> {
  try {
    const snap = await getDoc(doc(db, 'items', itemId, 'private', 'details'));
    return snap.exists() ? (snap.data() as PrivateItemDetails) : null;
  } catch {
    return null;
  }
}

export async function fetchItemMedia(
  itemId: string,
  mediaId?: string
): Promise<ItemMediaRecord | null> {
  const targetMediaId = mediaId?.trim() || 'primary';
  try {
    const snap = await getDoc(doc(db, 'items', itemId, 'media', targetMediaId));
    if (!snap.exists()) return null;
    const raw = snap.data() as Record<string, unknown>;
    // Support current schema (imageData, mimeType, fileName, fileSize, userId, createdAt)
    // and gracefully read any previously saved media doc using legacy field names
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
  } catch {
    return null;
  }
}

export async function fetchItemById(itemId: string): Promise<ItemRecord | null> {
  try {
    const snap = await getDoc(doc(db, 'items', itemId));
    return snap.exists() ? (snap.data() as ItemRecord) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `items/${itemId}`);
  }
}

export async function updateItemStatus(itemId: string, status: ItemRecord['status']): Promise<void> {
  try {
    await updateDoc(doc(db, 'items', itemId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `items/${itemId}`);
  }
}

export async function fetchUserMatches(uid: string): Promise<MatchRecord[]> {
  try {
    const q = query(
      collection(db, 'matches'),
      where('participantIds', 'array-contains', uid),
      orderBy('score', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as MatchRecord);
  } catch (err) {
    if (isMissingIndexError(err)) {
      try {
        const fallbackSnap = await getDocs(
          query(collection(db, 'matches'), where('participantIds', 'array-contains', uid), limit(30))
        );
        return fallbackSnap.docs
          .map((d) => d.data() as MatchRecord)
          .sort((a, b) => b.score - a.score);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'matches');
      }
    }
    handleFirestoreError(err, OperationType.LIST, 'matches');
  }
}

export async function runMatchInvestigation(match: MatchRecord): Promise<MatchRecord> {
  const [lost, found] = await Promise.all([
    fetchItemById(match.lostItemId),
    fetchItemById(match.foundItemId),
  ]);
  if (!lost || !found) {
    throw new Error('Could not load linked lost/found reports for investigation.');
  }

  const investigation = await apiInvestigateMatch(lost, found);
  const nextStatus = match.status === 'pending' ? 'investigating' : match.status;

  try {
    await updateDoc(doc(db, 'matches', match.id), {
      investigation,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `matches/${match.id}`);
  }

  return { ...match, investigation, status: nextStatus };
}

export async function startOwnershipClaim(params: {
  match: MatchRecord;
  claimantId: string;
  claimantName: string;
}): Promise<ClaimRecord> {
  if (params.match.lostReporterId !== params.claimantId) {
    throw new Error('Only the reporter of the lost item can initiate an ownership claim on this match.');
  }

  const foundItem = await fetchItemById(params.match.foundItemId);
  if (!foundItem) {
    throw new Error('Found item listing could not be loaded.');
  }

  // Note: Claimant NEVER reads foundItem's private/details directly.
  // Questions are generated server-side from public listing attributes (or by finder when present).
  const { questions } = await apiGenerateVerificationQuestions({
    itemTitle: foundItem.title,
    category: foundItem.category,
    publicDescription: foundItem.description,
    distinctiveTraits: foundItem.distinctiveTraits,
  });

  const claimId = generateId('clm');
  const nowIso = new Date().toISOString();
  const claimData = {
    id: claimId,
    matchId: params.match.id,
    lostItemId: params.match.lostItemId,
    foundItemId: params.match.foundItemId,
    itemTitle: foundItem.title,
    claimantId: params.claimantId,
    claimantName: sanitizeText(params.claimantName, LIMITS.NAME_MAX),
    finderId: params.match.foundReporterId,
    finderName: foundItem.reporterName,
    questions,
    answers: [] as string[],
    attemptCount: 0,
    maxAttempts: 3,
    locked: false,
    reviewerDecision: 'pending' as const,
    status: 'questions_ready' as const,
    history: [
      {
        action: 'claim_created',
        actorId: params.claimantId,
        at: nowIso,
        note: '3 leak-checked verification questions generated for claimant.',
      },
    ],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'claims', claimId), claimData);
    await updateDoc(doc(db, 'matches', params.match.id), {
      status: 'claim_submitted',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `claims/${claimId}`);
  }

  await createDeduplicatedNotification({
    userId: params.match.foundReporterId,
    matchId: params.match.id,
    eventType: 'new_claim',
    title: `New ownership claim for ${foundItem.title}`,
    body: `${params.claimantName} started verification for your found item report. Review once answers are submitted.`,
    linkPath: '/claims',
  });

  return {
    ...claimData,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function submitClaimAnswers(params: {
  claim: ClaimRecord;
  claimantId: string;
  answers: string[];
}): Promise<ClaimRecord> {
  if (params.claim.claimantId !== params.claimantId) {
    throw new Error('Only the claimant can submit answers for this claim.');
  }
  if (params.claim.locked || params.claim.attemptCount >= params.claim.maxAttempts) {
    throw new Error('This verification claim is locked after reaching the maximum 3 attempts.');
  }
  if (params.claim.status === 'approved' || params.claim.status === 'rejected') {
    throw new Error('This claim has already been finalized by the reporter.');
  }

  const sanitized = params.answers.map(neutralizeUntrustedAnswer);
  const nextAttempt = params.claim.attemptCount + 1;
  const locked = nextAttempt >= params.claim.maxAttempts;
  const nextStatus = locked ? 'locked' : 'submitted';

  let evaluationNotes = params.claim.evaluationNotes || '';
  try {
    const evalRes = await apiEvaluateAnswers({
      itemTitle: params.claim.itemTitle,
      questions: params.claim.questions,
      answers: sanitized,
    });
    evaluationNotes = evalRes.advisorySummary;
  } catch {
    evaluationNotes = 'Claimant answers recorded for manual review by the found-item reporter.';
  }

  const nowIso = new Date().toISOString();
  const nextHistory = [
    ...params.claim.history,
    {
      action: locked ? 'attempt_locked' : 'answers_submitted',
      actorId: params.claimantId,
      at: nowIso,
      note: `Verification attempt ${nextAttempt} of ${params.claim.maxAttempts} submitted.`,
    },
  ].slice(-15);

  try {
    await updateDoc(doc(db, 'claims', params.claim.id), {
      answers: sanitized,
      attemptCount: nextAttempt,
      locked,
      evaluationNotes,
      status: nextStatus,
      history: nextHistory,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `claims/${params.claim.id}`);
  }

  await createDeduplicatedNotification({
    userId: params.claim.finderId,
    matchId: params.claim.matchId,
    eventType: 'status_change',
    title: `Verification answers ready for ${params.claim.itemTitle}`,
    body: `${params.claim.claimantName} submitted verification attempt ${nextAttempt}/${params.claim.maxAttempts}. Your human review is required.`,
    linkPath: '/claims',
  });

  return {
    ...params.claim,
    answers: sanitized,
    attemptCount: nextAttempt,
    locked,
    evaluationNotes,
    status: nextStatus,
    history: nextHistory,
  };
}

export async function reviewClaimDecision(params: {
  claim: ClaimRecord;
  reviewerId: string;
  decision: 'approved' | 'rejected';
  reviewerNotes: string;
}): Promise<ClaimRecord> {
  if (params.claim.finderId !== params.reviewerId) {
    throw new Error('Only the original found-item reporter can approve or reject this claim.');
  }
  if (params.claim.status === 'approved' || params.claim.status === 'rejected') {
    throw new Error('Claim decision has already been finalized.');
  }

  const cleanNotes = sanitizeText(params.reviewerNotes, LIMITS.REVIEWER_NOTES_MAX);
  const nowIso = new Date().toISOString();
  const nextHistory = [
    ...params.claim.history,
    {
      action: params.decision === 'approved' ? 'claim_approved' : 'claim_rejected',
      actorId: params.reviewerId,
      at: nowIso,
      note: cleanNotes || `Reporter marked claim as ${params.decision}.`,
    },
  ].slice(-15);

  try {
    await updateDoc(doc(db, 'claims', params.claim.id), {
      reviewerDecision: params.decision,
      reviewerNotes: cleanNotes,
      status: params.decision,
      history: nextHistory,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `claims/${params.claim.id}`);
  }

  await createDeduplicatedNotification({
    userId: params.claim.claimantId,
    matchId: params.claim.matchId,
    eventType: params.decision === 'approved' ? 'claim_approved' : 'claim_rejected',
    title:
      params.decision === 'approved'
        ? `Ownership claim approved for ${params.claim.itemTitle}`
        : `Ownership claim declined for ${params.claim.itemTitle}`,
    body:
      params.decision === 'approved'
        ? 'Proceed to Recovery Hubs to schedule your safe handover slot.'
        : cleanNotes || 'The reporter could not verify ownership from the answers provided.',
    linkPath: params.decision === 'approved' ? '/recovery' : '/claims',
  });

  return {
    ...params.claim,
    reviewerDecision: params.decision,
    reviewerNotes: cleanNotes,
    status: params.decision,
    history: nextHistory,
  };
}

export async function fetchUserClaims(uid: string): Promise<ClaimRecord[]> {
  try {
    const [asClaimant, asFinder] = await Promise.all([
      getDocs(query(collection(db, 'claims'), where('claimantId', '==', uid), limit(30))),
      getDocs(query(collection(db, 'claims'), where('finderId', '==', uid), limit(30))),
    ]);

    const map = new Map<string, ClaimRecord>();
    for (const d of [...asClaimant.docs, ...asFinder.docs]) {
      const data = d.data() as ClaimRecord;
      map.set(data.id, data);
    }
    return Array.from(map.values());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'claims');
  }
}

export async function fetchUserNotifications(uid: string): Promise<NotificationRecord[]> {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as NotificationRecord);
  } catch (err) {
    if (isMissingIndexError(err)) {
      try {
        const fallbackSnap = await getDocs(
          query(collection(db, 'notifications'), where('userId', '==', uid), limit(40))
        );
        return fallbackSnap.docs
          .map((d) => d.data() as NotificationRecord)
          .sort((a, b) => toSortableMs(b.createdAt) - toSortableMs(a.createdAt));
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'notifications');
      }
    }
    handleFirestoreError(err, OperationType.LIST, 'notifications');
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

export async function fetchActiveHubs(): Promise<RecoveryHub[]> {
  try {
    const q = query(collection(db, 'hubs'), where('active', '==', true), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as RecoveryHub);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'hubs');
  }
}

export async function createRecoveryHub(params: {
  name: string;
  address: string;
  lat: number;
  lng: number;
  hours: string;
  contactInstructions: string;
  staffEmail: string;
}): Promise<RecoveryHub> {
  const hubId = generateId('hub');
  const hubDoc = {
    id: hubId,
    name: sanitizeText(params.name, 150),
    address: sanitizeText(params.address, 300),
    lat: params.lat,
    lng: params.lng,
    hours: sanitizeText(params.hours, 160),
    contactInstructions: sanitizeText(params.contactInstructions, 500),
    staffEmails: [params.staffEmail.toLowerCase()],
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'hubs', hubId), hubDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `hubs/${hubId}`);
  }

  return {
    ...hubDoc,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export async function fetchRecoveryRecords(uid: string, isHubStaff: boolean): Promise<RecoveryRecord[]> {
  try {
    if (isHubStaff) {
      const snap = await getDocs(query(collection(db, 'recovery_records'), limit(40)));
      return snap.docs.map((d) => d.data() as RecoveryRecord);
    }
    const [asClaimant, asFinder] = await Promise.all([
      getDocs(query(collection(db, 'recovery_records'), where('claimantId', '==', uid), limit(30))),
      getDocs(query(collection(db, 'recovery_records'), where('finderId', '==', uid), limit(30))),
    ]);
    const map = new Map<string, RecoveryRecord>();
    for (const d of [...asClaimant.docs, ...asFinder.docs]) {
      const data = d.data() as RecoveryRecord;
      map.set(data.id, data);
    }
    return Array.from(map.values());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'recovery_records');
  }
}

export async function scheduleRecoveryHandover(params: {
  claim: ClaimRecord;
  hub: RecoveryHub;
  handoverSlot: string;
  coordinationNote: string;
  contactShared: string;
  actorId: string;
  actorRole: UserRole;
}): Promise<RecoveryRecord> {
  if (params.claim.status !== 'approved') {
    throw new Error('A Recovery Hub handover can only be scheduled after the ownership claim is approved.');
  }
  const recordId = generateId('rec');
  const nowIso = new Date().toISOString();
  const recordDoc = {
    id: recordId,
    claimId: params.claim.id,
    matchId: params.claim.matchId,
    lostItemId: params.claim.lostItemId,
    foundItemId: params.claim.foundItemId,
    itemTitle: params.claim.itemTitle,
    claimantId: params.claim.claimantId,
    finderId: params.claim.finderId,
    hubId: params.hub.id,
    hubName: params.hub.name,
    hubAddress: params.hub.address,
    handoverSlot: sanitizeText(params.handoverSlot, LIMITS.HANDOVER_SLOT_MAX),
    coordinationNote: sanitizeText(params.coordinationNote, LIMITS.COORDINATION_NOTE_MAX),
    contactShared: sanitizeText(params.contactShared, LIMITS.CONTACT_SHARED_MAX),
    status: 'scheduled' as const,
    auditTrail: [
      {
        event: 'handover_scheduled',
        actorId: params.actorId,
        actorRole: params.actorRole,
        at: nowIso,
        note: `Scheduled handover at ${params.hub.name} for ${params.handoverSlot}.`,
      },
    ],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'recovery_records', recordId), recordDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `recovery_records/${recordId}`);
  }

  const recipientId =
    params.actorId === params.claim.claimantId ? params.claim.finderId : params.claim.claimantId;
  await createDeduplicatedNotification({
    userId: recipientId,
    matchId: params.claim.matchId,
    eventType: 'recovery_update',
    title: `Handover scheduled at ${params.hub.name}`,
    body: `Slot: ${params.handoverSlot}. Open Recovery Hubs for verified coordination instructions.`,
    linkPath: '/recovery',
  });

  return {
    ...recordDoc,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function advanceRecoveryRecord(params: {
  record: RecoveryRecord;
  action: 'confirm_receipt' | 'confirm_release' | 'confirm_recovered';
  actorId: string;
  actorRole: UserRole;
  note: string;
}): Promise<RecoveryRecord> {
  const nowIso = new Date().toISOString();
  const cleanNote = sanitizeText(params.note, 240);

  if (params.action === 'confirm_receipt') {
    if (params.actorRole !== 'hubStaff') {
      throw new Error('Only Recovery Hub staff can confirm item receipt.');
    }
    const nextTrail = [
      ...params.record.auditTrail,
      {
        event: 'hub_receipt_confirmed',
        actorId: params.actorId,
        actorRole: params.actorRole,
        at: nowIso,
        note: cleanNote || 'Hub staff logged item into secure custody.',
      },
    ].slice(-20);

    try {
      await updateDoc(doc(db, 'recovery_records', params.record.id), {
        status: 'received_at_hub',
        hubReceiptConfirmedAt: nowIso,
        hubReceiptConfirmedBy: params.actorId,
        auditTrail: nextTrail,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `recovery_records/${params.record.id}`);
    }
    return {
      ...params.record,
      status: 'received_at_hub',
      hubReceiptConfirmedAt: nowIso,
      hubReceiptConfirmedBy: params.actorId,
      auditTrail: nextTrail,
    };
  }

  if (params.action === 'confirm_release') {
    if (params.actorRole !== 'hubStaff') {
      throw new Error('Only Recovery Hub staff can confirm item release.');
    }
    const nextTrail = [
      ...params.record.auditTrail,
      {
        event: 'hub_release_confirmed',
        actorId: params.actorId,
        actorRole: params.actorRole,
        at: nowIso,
        note: cleanNote || 'Hub staff verified claimant ID and released item.',
      },
    ].slice(-20);

    try {
      await updateDoc(doc(db, 'recovery_records', params.record.id), {
        status: 'released_by_hub',
        hubReleaseConfirmedAt: nowIso,
        hubReleaseConfirmedBy: params.actorId,
        auditTrail: nextTrail,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `recovery_records/${params.record.id}`);
    }
    return {
      ...params.record,
      status: 'released_by_hub',
      hubReleaseConfirmedAt: nowIso,
      hubReleaseConfirmedBy: params.actorId,
      auditTrail: nextTrail,
    };
  }

  // confirm_recovered: ONLY the claimant (owner) can mark "recovered"
  if (params.record.claimantId !== params.actorId) {
    throw new Error('Only the verified owner (claimant) can confirm final item recovery.');
  }
  const nextTrail = [
    ...params.record.auditTrail,
    {
      event: 'user_confirmed_recovered',
      actorId: params.actorId,
      actorRole: params.actorRole,
      at: nowIso,
      note: cleanNote || 'Owner confirmed physical receipt of the item.',
    },
  ].slice(-20);

  try {
    await updateDoc(doc(db, 'recovery_records', params.record.id), {
      status: 'recovered',
      userRecoveryConfirmedAt: nowIso,
      handoverVerificationMethod: 'owner_direct',
      auditTrail: nextTrail,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `recovery_records/${params.record.id}`);
  }

  // Update lost item status to recovered if owned by claimant
  try {
    await updateDoc(doc(db, 'items', params.record.lostItemId), {
      status: 'recovered',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking if item already closed
  }

  return {
    ...params.record,
    status: 'recovered',
    userRecoveryConfirmedAt: nowIso,
    handoverVerificationMethod: 'owner_direct',
    auditTrail: nextTrail,
  };
}

export async function confirmRecoveryWithHandoverCode(params: {
  record: RecoveryRecord;
  rawCode: string;
  verifierId: string;
  verifierRole: UserRole;
}): Promise<RecoveryRecord> {
  if (params.record.claimantId === params.verifierId) {
    throw new Error('Owners cannot self-verify their own handover code. Share it with the finder or hub staff.');
  }
  if (params.record.finderId !== params.verifierId && params.verifierRole !== 'hubStaff') {
    throw new Error('Only the finder or authorized Recovery Hub staff can verify the handover code.');
  }

  const verified = await apiVerifyHandoverCode(params.record.id, params.rawCode);
  const nowIso = verified.verifiedAt || new Date().toISOString();
  const nextTrail = [
    ...params.record.auditTrail,
    {
      event: 'handover_code_verified',
      actorId: params.verifierId,
      actorRole: params.verifierRole,
      at: nowIso,
      note: 'One-time owner handover code verified server-side; item marked recovered.',
    },
  ].slice(-20);

  try {
    await updateDoc(doc(db, 'recovery_records', params.record.id), {
      status: 'recovered',
      handoverCodeVerifiedAt: nowIso,
      handoverCodeVerifiedBy: params.verifierId,
      handoverVerificationMethod: 'otp_code',
      auditTrail: nextTrail,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `recovery_records/${params.record.id}`);
  }

  await createDeduplicatedNotification({
    userId: params.record.claimantId,
    matchId: params.record.matchId,
    eventType: 'recovery_update',
    title: `Recovery confirmed for ${params.record.itemTitle}`,
    body: 'Your one-time handover code was verified and the item recovery is now complete.',
    linkPath: '/recovery',
  });

  return {
    ...params.record,
    status: 'recovered',
    handoverCodeVerifiedAt: nowIso,
    handoverCodeVerifiedBy: params.verifierId,
    handoverVerificationMethod: 'otp_code',
    auditTrail: nextTrail,
  };
}
