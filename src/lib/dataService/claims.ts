import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { ERROR_MESSAGES, PAGINATION_LIMITS, VERIFICATION_CONFIG } from '../../config/appConfig';
import { db } from '../firebase';
import { handleFirestoreError, OperationType } from '../firestoreErrors';
import { AppError, logStructuredWarning } from '../errors';
import { apiEvaluateAnswers, apiGenerateVerificationQuestions } from '../apiClient';
import { LIMITS, neutralizeUntrustedAnswer, sanitizeText } from '../validation';
import type { ClaimRecord, MatchRecord } from '../../types/findora';
import { createDeduplicatedNotification } from './notifications';
import { fetchItemById, generateId, mergeDocsById } from './shared';

/**
 * Initiates an ownership verification claim for a candidate match on behalf of the
 * lost-item reporter, generating 3 server-side leak-checked questions.
 *
 * @param params - Match context and claimant identity.
 * @throws {@link AppError} if the caller is not the lost-item reporter or found item is missing.
 */
export async function startOwnershipClaim(params: {
  match: MatchRecord;
  claimantId: string;
  claimantName: string;
}): Promise<ClaimRecord> {
  if (params.match.lostReporterId !== params.claimantId) {
    throw new AppError({
      code: 'CLAIM_UNAUTHORIZED',
      category: 'authorization',
      message: ERROR_MESSAGES.CLAIM_LOST_REPORTER_ONLY,
      statusCode: 403,
    });
  }

  if (
    params.match.status === 'claim_submitted' ||
    params.match.status === 'resolved' ||
    params.match.status === 'dismissed'
  ) {
    throw new AppError({
      code: 'CLAIM_ALREADY_EXISTS',
      category: 'conflict',
      message: 'An ownership claim has already been submitted or closed for this match.',
      statusCode: 409,
    });
  }

  const foundItem = await fetchItemById(params.match.foundItemId);
  if (!foundItem) {
    throw new AppError({
      code: 'FOUND_ITEM_NOT_FOUND',
      category: 'not_found',
      message: 'Found item listing could not be loaded.',
      statusCode: 404,
    });
  }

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
    maxAttempts: VERIFICATION_CONFIG.MAX_ATTEMPTS,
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

/**
 * Submits a claimant's sanitized answers for a verification attempt, enforcing the
 * 3-attempt lockout and generating an advisory summary for the human finder reviewer.
 *
 * @param params - Active claim, claimant UID, and 3 submitted answers.
 * @throws {@link AppError} if unauthorized, locked, or already finalized.
 */
export async function submitClaimAnswers(params: {
  claim: ClaimRecord;
  claimantId: string;
  answers: string[];
}): Promise<ClaimRecord> {
  if (params.claim.claimantId !== params.claimantId) {
    throw new AppError({
      code: 'CLAIM_UNAUTHORIZED',
      category: 'authorization',
      message: ERROR_MESSAGES.CLAIM_CLAIMANT_ONLY,
      statusCode: 403,
    });
  }
  if (params.claim.locked || params.claim.attemptCount >= params.claim.maxAttempts) {
    throw new AppError({
      code: 'CLAIM_LOCKED',
      category: 'conflict',
      message: ERROR_MESSAGES.CLAIM_LOCKED,
      statusCode: 409,
    });
  }
  if (params.claim.status === 'approved' || params.claim.status === 'rejected') {
    throw new AppError({
      code: 'CLAIM_FINALIZED',
      category: 'conflict',
      message: ERROR_MESSAGES.CLAIM_FINALIZED,
      statusCode: 409,
    });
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
  } catch (err) {
    logStructuredWarning('dataService.claims.evaluateAnswersFallback', err, {
      claimId: params.claim.id,
    });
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
  ].slice(-VERIFICATION_CONFIG.CLAIM_HISTORY_LIMIT);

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

/**
 * Records the original found-item reporter's final human approval or rejection
 * on an ownership verification claim.
 *
 * @param params - Active claim, reviewer UID, decision, and optional reviewer notes.
 * @throws {@link AppError} if caller is not the found-item reporter or claim is already finalized.
 */
export async function reviewClaimDecision(params: {
  claim: ClaimRecord;
  reviewerId: string;
  decision: 'approved' | 'rejected';
  reviewerNotes: string;
}): Promise<ClaimRecord> {
  if (params.claim.finderId !== params.reviewerId) {
    throw new AppError({
      code: 'CLAIM_REVIEW_UNAUTHORIZED',
      category: 'authorization',
      message: ERROR_MESSAGES.CLAIM_FINDER_ONLY,
      statusCode: 403,
    });
  }
  if (params.claim.status === 'approved' || params.claim.status === 'rejected') {
    throw new AppError({
      code: 'CLAIM_FINALIZED',
      category: 'conflict',
      message: 'Claim decision has already been finalized.',
      statusCode: 409,
    });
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
  ].slice(-VERIFICATION_CONFIG.CLAIM_HISTORY_LIMIT);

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

/**
 * Fetches all ownership verification claims where the authenticated user is either
 * the claimant or the original found-item reporter.
 *
 * @param uid - Authenticated user ID.
 */
export async function fetchUserClaims(uid: string): Promise<ClaimRecord[]> {
  try {
    const [asClaimant, asFinder] = await Promise.all([
      getDocs(
        query(
          collection(db, 'claims'),
          where('claimantId', '==', uid),
          limit(PAGINATION_LIMITS.USER_CLAIMS_PER_ROLE)
        )
      ),
      getDocs(
        query(
          collection(db, 'claims'),
          where('finderId', '==', uid),
          limit(PAGINATION_LIMITS.USER_CLAIMS_PER_ROLE)
        )
      ),
    ]);
    return mergeDocsById<ClaimRecord>(asClaimant.docs, asFinder.docs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'claims');
  }
}
