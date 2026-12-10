import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGroundedMatchScore } from '../src/lib/matching';
import type {
  ClaimRecord,
  ItemRecord,
  MatchRecord,
  RecoveryHub,
  RecoveryRecord,
} from '../src/types/findora';

// ---------------------------------------------------------------------------
// Stateful in-memory Firestore + API client mock for failure & workflow testing
// ---------------------------------------------------------------------------
const {
  store,
  authState,
  failModes,
  mockApiScoreMatch,
  mockApiInvestigateMatch,
  mockApiEvaluateAnswers,
  mockApiVerifyHandoverCode,
} = vi.hoisted(() => ({
  store: new Map<string, Record<string, any>>(),
  authState: { currentUser: { uid: 'uid_owner', email: 'owner@example.com' } as any },
  failModes: {
    failOrderByIndex: false,
    failGetDocs: false,
    failUpdateDoc: false,
    failGetDoc: false,
  },
  mockApiScoreMatch: vi.fn(),
  mockApiInvestigateMatch: vi.fn(),
  mockApiEvaluateAnswers: vi.fn(),
  mockApiVerifyHandoverCode: vi.fn(),
}));

vi.mock('../src/lib/firebase', () => ({
  auth: authState,
  db: { __mockDb: true },
}));

vi.mock('../src/lib/apiClient', () => ({
  apiExtractAttributes: vi.fn(),
  apiGenerateVerificationQuestions: vi.fn(),
  apiScoreMatch: (...args: unknown[]) => mockApiScoreMatch(...args),
  apiInvestigateMatch: (...args: unknown[]) => mockApiInvestigateMatch(...args),
  apiEvaluateAnswers: (...args: unknown[]) => mockApiEvaluateAnswers(...args),
  apiVerifyHandoverCode: (...args: unknown[]) => mockApiVerifyHandoverCode(...args),
}));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, name: string) => ({ __col: name }),
  doc: (_db: unknown, ...segments: string[]) => ({ __path: segments.join('/') }),
  where: (field: string, op: string, value: unknown) => ({ __type: 'where', field, op, value }),
  orderBy: (field: string, dir = 'asc') => ({ __type: 'orderBy', field, dir }),
  limit: (n: number) => ({ __type: 'limit', n }),
  startAfter: (cursor: unknown) => ({ __type: 'startAfter', cursor }),
  documentId: () => '__name__',
  serverTimestamp: () => new Date().toISOString(),
  query: (col: { __col: string }, ...constraints: any[]) => ({
    __col: col.__col,
    constraints,
  }),
  getDoc: async (ref: { __path: string }) => {
    if (failModes.failGetDoc) {
      throw new Error('Permission denied on getDoc');
    }
    const data = store.get(ref.__path);
    return {
      id: ref.__path.split('/').pop(),
      exists: () => Boolean(data),
      data: () => data,
    };
  },
  setDoc: async (ref: { __path: string }, payload: Record<string, any>) => {
    store.set(ref.__path, { ...payload });
  },
  updateDoc: async (ref: { __path: string }, patch: Record<string, any>) => {
    if (failModes.failUpdateDoc) {
      throw new Error('Firestore unavailable during updateDoc');
    }
    const existing = store.get(ref.__path) ?? {};
    store.set(ref.__path, { ...existing, ...patch });
  },
  getDocs: async (q: { __col: string; constraints?: any[] }) => {
    if (failModes.failGetDocs) {
      throw new Error('Firestore network outage');
    }
    const constraints = q.constraints ?? [];
    if (failModes.failOrderByIndex && constraints.some((c) => c.__type === 'orderBy')) {
      const err: any = new Error('The query requires an index.');
      err.code = 'failed-precondition';
      throw err;
    }
    const prefix = `${q.__col}/`;
    let docs = Array.from(store.entries())
      .filter(([key]) => key.startsWith(prefix) && key.slice(prefix.length).indexOf('/') === -1)
      .map(([key, data]) => ({
        id: key.slice(prefix.length),
        data: () => data,
      }));

    for (const c of constraints) {
      if (c.__type === 'where') {
        docs = docs.filter((d) => {
          const val = d.data()[c.field];
          if (c.op === '==') return val === c.value;
          if (c.op === 'in') return Array.isArray(c.value) && c.value.includes(val);
          if (c.op === 'array-contains') return Array.isArray(val) && val.includes(c.value);
          return true;
        });
      }
    }
    const limitConstraint = constraints.find((c) => c.__type === 'limit');
    if (limitConstraint) {
      docs = docs.slice(0, limitConstraint.n);
    }
    return { docs };
  },
  runTransaction: async (_db: unknown, fn: (tx: any) => Promise<any>) => {
    const tx = {
      get: async (ref: { __path: string }) => {
        const data = store.get(ref.__path);
        return { exists: () => Boolean(data), data: () => data };
      },
      set: (ref: { __path: string }, payload: Record<string, any>) => {
        store.set(ref.__path, { ...payload });
      },
    };
    return fn(tx);
  },
  writeBatch: () => ({
    set: vi.fn(),
    commit: vi.fn(),
  }),
}));

import {
  advanceRecoveryRecord,
  confirmRecoveryWithHandoverCode,
  createRecoveryHub,
  fetchItemMedia,
  fetchNearbyOpenReports,
  fetchPrivateItemDetails,
  fetchUserMatches,
  fetchUserNotifications,
  markNotificationRead,
  reviewClaimDecision,
  runMatchingForItem,
  runMatchInvestigation,
  scheduleRecoveryHandover,
  submitClaimAnswers,
} from '../src/lib/dataService';

function makeItem(overrides: Partial<ItemRecord> = {}): ItemRecord {
  return {
    id: 'itm_lost_1',
    type: 'lost',
    reporterId: 'uid_owner',
    reporterName: 'Asha',
    title: 'Sony WH-1000XM5 Headphones',
    category: 'electronics',
    description: 'Black Sony noise cancelling headphones in travel case.',
    eventTime: '2026-06-01T10:00:00.000Z',
    locationArea: 'Union Square',
    approxLat: 37.7879,
    approxLng: -122.4074,
    distinctiveTraits: 'Silver scratch on left headband',
    extractedAttributes: {
      category: 'electronics',
      colors: ['black'],
      brand: 'sony',
      shape: 'over-ear',
      materials: ['plastic'],
      marks: ['silver scratch'],
      keywords: ['sony', 'headphones', 'case'],
      summary: 'Black Sony headphones.',
      source: 'text-only',
      analyzedAt: '2026-06-01T10:05:00.000Z',
    },
    hasPrivateClue: true,
    hasPhoto: false,
    status: 'open',
    createdAt: '2026-06-01T10:05:00.000Z',
    updatedAt: '2026-06-01T10:05:00.000Z',
    ...overrides,
  };
}

describe('Critical Business Logic — Firebase Failures, AI Matching Edge Cases & Recovery Workflows', () => {
  beforeEach(() => {
    store.clear();
    vi.clearAllMocks();
    failModes.failOrderByIndex = false;
    failModes.failGetDocs = false;
    failModes.failUpdateDoc = false;
    failModes.failGetDoc = false;
    authState.currentUser = { uid: 'uid_owner', email: 'owner@example.com' };
  });

  describe('Firebase failure and graceful degradation scenarios', () => {
    it('supports custom maxResults in fetchNearbyOpenReports and propagates Firestore list errors', async () => {
      store.set('items/itm_1', makeItem({ id: 'itm_1' }));
      store.set('items/itm_2', makeItem({ id: 'itm_2' }));
      store.set('items/itm_3', makeItem({ id: 'itm_3' }));

      const limited = await fetchNearbyOpenReports(2);
      expect(limited).toHaveLength(2);

      failModes.failGetDocs = true;
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(fetchNearbyOpenReports(10)).rejects.toThrow(/Firestore network outage/);
      } finally {
        errSpy.mockRestore();
      }
    });

    it('falls back to client-side timestamp sorting when notifications composite index is missing', async () => {
      store.set('notifications/n_old', {
        id: 'n_old',
        userId: 'uid_owner',
        createdAt: '2026-06-01T08:00:00.000Z',
      });
      store.set('notifications/n_new', {
        id: 'n_new',
        userId: 'uid_owner',
        createdAt: '2026-06-02T12:00:00.000Z',
      });

      failModes.failOrderByIndex = true;
      const list = await fetchUserNotifications('uid_owner');
      expect(list.map((n) => n.id)).toEqual(['n_new', 'n_old']);

      // Mark read succeeds, then fails cleanly when Firestore update fails
      await markNotificationRead('n_new');
      expect(store.get('notifications/n_new')?.read).toBe(true);

      failModes.failUpdateDoc = true;
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await expect(markNotificationRead('n_new')).rejects.toThrow(/Firestore unavailable/);
      } finally {
        errSpy.mockRestore();
      }
    });

    it('returns null gracefully with structured warning when private details or media read fails or is corrupt', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        // Corrupt media document fails validation and returns null
        store.set('items/itm_bad/media/primary', {
          imageData: 'not-valid-base64!!!',
          mimeType: 'application/pdf',
          fileName: 'bad.pdf',
          fileSize: 999_999,
          userId: 'uid_owner',
        });
        expect(await fetchItemMedia('itm_bad')).toBeNull();

        // Permission error on private details & media returns null without crashing caller
        failModes.failGetDoc = true;
        expect(await fetchPrivateItemDetails('itm_secret')).toBeNull();
        expect(await fetchItemMedia('itm_secret', 'med_1')).toBeNull();
        expect(warnSpy).toHaveBeenCalledTimes(2);
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('AI matching edge cases and investigation workflows', () => {
    it('gracefully falls back to deterministic matching when Gemini reasoning fails and skips duplicate matches', async () => {
      const lost = makeItem({ id: 'itm_lost_edge', type: 'lost', reporterId: 'uid_owner' });
      const found = makeItem({
        id: 'itm_found_edge',
        type: 'found',
        reporterId: 'uid_finder',
        eventTime: '2026-06-01T11:30:00.000Z',
      });
      store.set(`items/${lost.id}`, lost);
      store.set(`items/${found.id}`, found);

      // Simulate Gemini backend failure
      mockApiScoreMatch.mockRejectedValue(new Error('503 Gemini unavailable'));
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const createdFirst = await runMatchingForItem(lost);
        expect(createdFirst).toBe(1);

        const matches = await fetchUserMatches('uid_owner');
        expect(matches).toHaveLength(1);
        expect(matches[0]?.score).toBeGreaterThanOrEqual(70);

        // Re-running scan does NOT create duplicate matches
        const createdSecond = await runMatchingForItem(lost);
        expect(createdSecond).toBe(0);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('handles runMatchInvestigation missing items (404 AppError) and persists report on success', async () => {
      const match: MatchRecord = {
        id: 'itm_l__itm_f',
        lostItemId: 'itm_l',
        foundItemId: 'itm_f',
        lostItemTitle: 'Lost',
        foundItemTitle: 'Found',
        lostReporterId: 'uid_owner',
        foundReporterId: 'uid_finder',
        participantIds: ['uid_owner', 'uid_finder'],
        score: 82,
        breakdown: { similarity: 80, reasoning: 85, distance: 90, time: 75 },
        weights: { similarity: 0.4, reasoning: 0.3, distance: 0.15, time: 0.15 },
        evidence: {
          supporting: [],
          conflicting: [],
          missing: [],
          explanation: 'Test',
          locationCompatibility: 'Close',
          timeCompatibility: 'Same day',
          nextAction: 'Investigate',
        },
        status: 'pending',
        createdAt: '2026-06-01T10:00:00.000Z',
        updatedAt: '2026-06-01T10:00:00.000Z',
      };

      // Missing items throw AppError 404
      await expect(runMatchInvestigation(match)).rejects.toMatchObject({
        code: 'MATCH_ITEMS_NOT_FOUND',
        statusCode: 404,
      });

      // Populate items and match, then run investigation
      store.set('items/itm_l', makeItem({ id: 'itm_l', type: 'lost' }));
      store.set('items/itm_f', makeItem({ id: 'itm_f', type: 'found', reporterId: 'uid_finder' }));
      store.set(`matches/${match.id}`, match);
      mockApiInvestigateMatch.mockResolvedValue({
        matchingTraits: ['Brand Sony', 'Black finish'],
        conflictingTraits: [],
        recommendation: 'proceed_to_verification',
        rationale: 'Strong physical and temporal match.',
        investigatedAt: '2026-06-01T12:00:00.000Z',
      });

      const updated = await runMatchInvestigation(match);
      expect(updated.status).toBe('investigating');
      expect(updated.investigation?.recommendation).toBe('proceed_to_verification');
      expect(store.get(`matches/${match.id}`)?.status).toBe('investigating');
    });

    it('clamps out-of-range Gemini scores and recovers safely from zero-sum custom weights or NaN reasoning', () => {
      const lost = makeItem();
      const found = makeItem({
        id: 'itm_f2',
        type: 'found',
        reporterId: 'uid_finder',
        eventTime: '2026-05-29T00:00:00.000Z', // Found >48h BEFORE lost -> chronological conflict
      });

      const clampedHigh = buildGroundedMatchScore(lost, found, {
        geminiReasoningScore: 999,
        weights: { similarity: 0, reasoning: 0, distance: 0, time: 0 },
      });
      expect(clampedHigh.breakdown.reasoning).toBe(100);
      expect(clampedHigh.weights.similarity).toBeCloseTo(0.4, 5);
      expect(clampedHigh.evidence.conflicting.some((c) => /chronological conflict/i.test(c))).toBe(
        true
      );

      const nanReasoning = buildGroundedMatchScore(lost, found, {
        geminiReasoningScore: Number.NaN,
      });
      expect(nanReasoning.breakdown.reasoning).toBe(nanReasoning.breakdown.similarity);
    });
  });

  describe('Claim verification lockout and full Recovery Hub lifecycle workflows', () => {
    it('locks a claim on attempt 3 with graceful Gemini evaluation fallback and supports finder rejection', async () => {
      const claim: ClaimRecord = {
        id: 'clm_wf_1',
        matchId: 'm_wf_1',
        lostItemId: 'itm_l1',
        foundItemId: 'itm_f1',
        itemTitle: 'Sony Headphones',
        claimantId: 'uid_owner',
        claimantName: 'Asha',
        finderId: 'uid_finder',
        finderName: 'Ben',
        questions: [
          { id: 'q1', topic: 'mark', prompt: 'Q1' },
          { id: 'q2', topic: 'name', prompt: 'Q2' },
          { id: 'q3', topic: 'cable', prompt: 'Q3' },
        ],
        answers: [],
        attemptCount: 2,
        maxAttempts: 3,
        locked: false,
        reviewerDecision: 'pending',
        status: 'submitted',
        history: [],
        createdAt: '2026-06-01T10:00:00.000Z',
        updatedAt: '2026-06-01T10:00:00.000Z',
      };
      store.set(`claims/${claim.id}`, claim);

      // Even if advisory Gemini evaluation fails, attempt 3 still locks cleanly
      mockApiEvaluateAnswers.mockRejectedValueOnce(new Error('Gemini offline'));
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      let lockedClaim: ClaimRecord;
      try {
        lockedClaim = await submitClaimAnswers({
          claim,
          claimantId: 'uid_owner',
          answers: ['Ans 1', 'Ans 2', 'Ans 3'],
        });
      } finally {
        warnSpy.mockRestore();
      }
      expect(lockedClaim.attemptCount).toBe(3);
      expect(lockedClaim.locked).toBe(true);
      expect(lockedClaim.status).toBe('locked');
      expect(lockedClaim.evaluationNotes).toContain('manual review');

      // Finder can reject a locked claim and notify claimant
      const rejected = await reviewClaimDecision({
        claim: lockedClaim,
        reviewerId: 'uid_finder',
        decision: 'rejected',
        reviewerNotes: 'Serial prefix did not match.',
      });
      expect(rejected.status).toBe('rejected');

      // Double-finalization is rejected with 409 CLAIM_FINALIZED
      await expect(
        reviewClaimDecision({
          claim: rejected,
          reviewerId: 'uid_finder',
          decision: 'approved',
          reviewerNotes: 'Too late',
        })
      ).rejects.toMatchObject({ code: 'CLAIM_FINALIZED', statusCode: 409 });
    });

    it('executes complete Recovery Hub custody chain and enforces participant, transition, and OTP handover rules', async () => {
      const hub: RecoveryHub = await createRecoveryHub({
        name: 'Central Transit Hub',
        address: '100 Market St, San Francisco',
        lat: 37.79,
        lng: -122.4,
        hours: '08:00-20:00',
        contactInstructions: 'Bring photo ID to Desk A',
        staffEmail: 'staff@hub.org',
      });
      expect(store.has(`hubs/${hub.id}`)).toBe(true);

      const approvedClaim: ClaimRecord = {
        id: 'clm_rec_1',
        matchId: 'm_rec_1',
        lostItemId: 'itm_lost_rec',
        foundItemId: 'itm_found_rec',
        itemTitle: 'Sony Headphones',
        claimantId: 'uid_owner',
        claimantName: 'Asha',
        finderId: 'uid_finder',
        finderName: 'Ben',
        questions: [
          { id: 'q1', topic: 'a', prompt: 'Q1' },
          { id: 'q2', topic: 'b', prompt: 'Q2' },
          { id: 'q3', topic: 'c', prompt: 'Q3' },
        ],
        answers: ['A1', 'A2', 'A3'],
        attemptCount: 1,
        maxAttempts: 3,
        locked: false,
        reviewerDecision: 'approved',
        status: 'approved',
        history: [],
        createdAt: '2026-06-01T10:00:00.000Z',
        updatedAt: '2026-06-01T10:00:00.000Z',
      };
      store.set('items/itm_lost_rec', makeItem({ id: 'itm_lost_rec' }));

      // Unauthorized third party cannot schedule a handover (Defect #3 fix verification)
      await expect(
        scheduleRecoveryHandover({
          claim: approvedClaim,
          hub,
          handoverSlot: 'Tomorrow 2pm',
          coordinationNote: 'Desk A',
          contactShared: 'None',
          actorId: 'uid_stranger',
          actorRole: 'user',
        })
      ).rejects.toMatchObject({ code: 'RECOVERY_SCHEDULE_UNAUTHORIZED', statusCode: 403 });

      // Approved claimant schedules handover
      const scheduled = await scheduleRecoveryHandover({
        claim: approvedClaim,
        hub,
        handoverSlot: 'Tomorrow 2pm',
        coordinationNote: 'Desk A',
        contactShared: 'owner@example.com',
        actorId: 'uid_owner',
        actorRole: 'user',
      });
      expect(scheduled.status).toBe('scheduled');

      // Out-of-order release before receipt is blocked (Defect #3 fix verification)
      await expect(
        advanceRecoveryRecord({
          record: scheduled,
          action: 'confirm_release',
          actorId: 'uid_staff',
          actorRole: 'hubStaff',
          note: 'Premature release',
        })
      ).rejects.toMatchObject({ code: 'RECOVERY_INVALID_TRANSITION', statusCode: 409 });

      // Hub staff confirms receipt -> then confirms release
      const received = await advanceRecoveryRecord({
        record: scheduled,
        action: 'confirm_receipt',
        actorId: 'uid_staff',
        actorRole: 'hubStaff',
        note: 'Logged into safe locker #4',
      });
      expect(received.status).toBe('received_at_hub');

      const released = await advanceRecoveryRecord({
        record: received,
        action: 'confirm_release',
        actorId: 'uid_staff',
        actorRole: 'hubStaff',
        note: 'Verified owner ID and released',
      });
      expect(released.status).toBe('released_by_hub');

      // Owner confirms final recovery -> marks lost item recovered
      const recovered = await advanceRecoveryRecord({
        record: released,
        action: 'confirm_recovered',
        actorId: 'uid_owner',
        actorRole: 'user',
        note: 'Item received in good condition',
      });
      expect(recovered.status).toBe('recovered');
      expect(store.get('items/itm_lost_rec')?.status).toBe('recovered');

      // Further mutation on finalized recovery record is rejected with 409
      await expect(
        advanceRecoveryRecord({
          record: recovered,
          action: 'confirm_receipt',
          actorId: 'uid_staff',
          actorRole: 'hubStaff',
          note: 'Replay',
        })
      ).rejects.toMatchObject({ code: 'RECOVERY_FINALIZED', statusCode: 409 });

      // OTP Handover confirmation by finder succeeds, and stranger is rejected
      const secondRec: RecoveryRecord = { ...scheduled, id: 'rec_otp_2' };
      store.set(`recovery_records/${secondRec.id}`, secondRec);

      await expect(
        confirmRecoveryWithHandoverCode({
          record: secondRec,
          rawCode: 'ABC-234',
          verifierId: 'uid_stranger',
          verifierRole: 'user',
        })
      ).rejects.toMatchObject({ code: 'HANDOVER_VERIFIER_UNAUTHORIZED', statusCode: 403 });

      mockApiVerifyHandoverCode.mockResolvedValueOnce({
        verified: true,
        verifiedAt: '2026-06-02T14:00:00.000Z',
        verifiedBy: 'uid_finder',
        verificationProof: 'v1.proof.sig',
      });
      const otpRecovered = await confirmRecoveryWithHandoverCode({
        record: secondRec,
        rawCode: 'ABC-234',
        verifierId: 'uid_finder',
        verifierRole: 'user',
      });
      expect(otpRecovered.status).toBe('recovered');
      expect(otpRecovered.handoverVerificationMethod).toBe('otp_code');
    });
  });
});
