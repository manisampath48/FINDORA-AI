import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { MATCHING_CONFIG, PAGINATION_LIMITS, STATUS_GROUPS } from '../../config/appConfig';
import { db } from '../firebase';
import { handleFirestoreError, OperationType } from '../firestoreErrors';
import { AppError, logStructuredWarning } from '../errors';
import { apiInvestigateMatch, apiScoreMatch } from '../apiClient';
import { emitAgentActivity } from '../agentBus';
import {
  buildGroundedMatchScore,
  CANDIDATE_LIMIT,
  DEFAULT_MATCH_WEIGHTS,
  filterCandidates,
  MATCH_SCORE_THRESHOLD,
} from '../matching';
import { buildMatchId } from '../validation';
import type { ItemRecord, MatchRecord, MatchWeights } from '../../types/findora';
import { createDeduplicatedNotification } from './notifications';
import { fetchItemById, isMissingIndexError } from './shared';

async function fetchOppositeCandidatePool(oppositeType: 'lost' | 'found'): Promise<ItemRecord[]> {
  try {
    const q = query(
      collection(db, 'items'),
      where('type', '==', oppositeType),
      where('status', 'in', [...STATUS_GROUPS.ACTIVE_ITEM_STATUSES]),
      limit(PAGINATION_LIMITS.CANDIDATE_POOL_QUERY)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as ItemRecord);
  } catch (err) {
    if (isMissingIndexError(err)) {
      try {
        const fallbackQ = query(
          collection(db, 'items'),
          where('status', 'in', [...STATUS_GROUPS.ACTIVE_ITEM_STATUSES]),
          limit(PAGINATION_LIMITS.CANDIDATE_POOL_QUERY)
        );
        const snap = await getDocs(fallbackQ);
        return snap.docs
          .map((d) => d.data() as ItemRecord)
          .filter((item) => item.type === oppositeType);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'items');
      }
    }
    handleFirestoreError(err, OperationType.LIST, 'items');
  }
}

async function evaluateAndPersistCandidate(
  lost: ItemRecord,
  found: ItemRecord,
  weights: MatchWeights
): Promise<boolean> {
  const matchId = buildMatchId(lost.id, found.id);

  // Check if match already exists to prevent duplicates
  try {
    const existingSnap = await getDoc(doc(db, 'matches', matchId));
    if (existingSnap.exists()) return false;
  } catch (err) {
    logStructuredWarning('dataService.matches.existingCheck', err, { matchId });
  }

  let geminiScore: number | null = null;
  let geminiExplanation: string | null = null;
  try {
    const reasoning = await apiScoreMatch(lost, found);
    geminiScore = reasoning.reasoningScore;
    geminiExplanation = reasoning.explanation;
  } catch (err) {
    logStructuredWarning('dataService.matches.geminiScoreFallback', err, { matchId });
  }

  const result = buildGroundedMatchScore(lost, found, {
    geminiReasoningScore: geminiScore,
    geminiExplanation,
    weights,
  });

  if (result.score < MATCH_SCORE_THRESHOLD) return false;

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
    return true;
  } catch (err) {
    logStructuredWarning('dataService.matches.persistMatch', err, { matchId });
    return false;
  }
}

/**
 * Scans open opposite-type listings against a source item, runs weighted deterministic
 * and Gemini semantic scoring, persists deduplicated match records above threshold,
 * and dispatches notifications to both participants.
 *
 * @param sourceItem - Newly submitted or re-scanned lost/found item.
 * @param weights - Optional custom weight vector (defaults to {@link DEFAULT_MATCH_WEIGHTS}).
 * @returns Number of newly persisted candidate matches.
 */
export async function runMatchingForItem(
  sourceItem: ItemRecord,
  weights: MatchWeights = DEFAULT_MATCH_WEIGHTS
): Promise<number> {
  const oppositeType = sourceItem.type === 'lost' ? 'found' : 'lost';
  emitAgentActivity(
    'retrieve',
    `Retrieving open ${oppositeType} reports for "${sourceItem.title}"`
  );

  const candidatePool = await fetchOppositeCandidatePool(oppositeType);
  emitAgentActivity('match', `Scoring ${candidatePool.length} candidate listing(s)`);

  const filtered = filterCandidates(sourceItem, candidatePool, {
    maxCandidates: CANDIDATE_LIMIT,
  });

  let createdCount = 0;
  const topCandidates = filtered.slice(0, MATCHING_CONFIG.MAX_GEMINI_CANDIDATES_PER_SCAN);

  for (const candidate of topCandidates) {
    const lost = sourceItem.type === 'lost' ? sourceItem : candidate;
    const found = sourceItem.type === 'found' ? sourceItem : candidate;
    const created = await evaluateAndPersistCandidate(lost, found, weights);
    if (created) createdCount += 1;
  }

  emitAgentActivity(
    'match',
    `Completed matching scan (${createdCount} new candidate${createdCount === 1 ? '' : 's'})`,
    true
  );
  return createdCount;
}

/**
 * Fetches candidate matches where the user is either the lost or found reporter,
 * sorted descending by composite match score.
 *
 * @param uid - Authenticated user ID.
 */
export async function fetchUserMatches(uid: string): Promise<MatchRecord[]> {
  try {
    const q = query(
      collection(db, 'matches'),
      where('participantIds', 'array-contains', uid),
      orderBy('score', 'desc'),
      limit(PAGINATION_LIMITS.USER_MATCHES)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as MatchRecord);
  } catch (err) {
    if (isMissingIndexError(err)) {
      try {
        const fallbackSnap = await getDocs(
          query(
            collection(db, 'matches'),
            where('participantIds', 'array-contains', uid),
            limit(PAGINATION_LIMITS.USER_MATCHES)
          )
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

/**
 * Runs the server-side Investigation Agent on a candidate match and persists
 * its advisory report back to Firestore.
 *
 * @param match - Candidate match to investigate.
 * @returns Updated match record containing the generated investigation report.
 * @throws {@link AppError} if linked lost/found items cannot be loaded.
 */
export async function runMatchInvestigation(match: MatchRecord): Promise<MatchRecord> {
  const [lost, found] = await Promise.all([
    fetchItemById(match.lostItemId),
    fetchItemById(match.foundItemId),
  ]);
  if (!lost || !found) {
    throw new AppError({
      code: 'MATCH_ITEMS_NOT_FOUND',
      category: 'not_found',
      message: 'Could not load linked lost/found reports for investigation.',
      statusCode: 404,
    });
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
