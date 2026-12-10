import { describe, expect, it, vi } from 'vitest';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import {
  generateId,
  isMissingIndexError,
  mergeDocsById,
  toSortableMs,
  ItemSubmissionError,
} from '../src/lib/dataService/shared';
import {
  reviewClaimDecision,
  startOwnershipClaim,
  submitClaimAnswers,
} from '../src/lib/dataService/claims';
import {
  advanceRecoveryRecord,
  confirmRecoveryWithHandoverCode,
  scheduleRecoveryHandover,
} from '../src/lib/dataService/recovery';
import {
  defaultDateTimeLocal,
  getStageLabel,
  parseSubmitError,
} from '../src/components/report/reportErrorUtils';
import type { ClaimRecord, MatchRecord, RecoveryHub, RecoveryRecord } from '../src/types/findora';

// Keep Firestore module inert for pure guard tests
vi.mock('../src/lib/firebase', () => ({
  auth: { currentUser: null },
  db: {},
}));

const sampleMatch: MatchRecord = {
  id: 'm_1',
  lostItemId: 'itm_lost_1',
  foundItemId: 'itm_found_1',
  lostItemTitle: 'Black Backpack',
  foundItemTitle: 'Black Travel Pack',
  lostReporterId: 'uid_owner',
  foundReporterId: 'uid_finder',
  participantIds: ['uid_owner', 'uid_finder'],
  score: 84,
  breakdown: { similarity: 85, reasoning: 82, distance: 90, time: 80 },
  weights: { similarity: 0.4, reasoning: 0.3, distance: 0.15, time: 0.15 },
  evidence: {
    supporting: ['Color matches'],
    conflicting: [],
    missing: [],
    explanation: 'Strong match',
    locationCompatibility: 'Close',
    timeCompatibility: 'Same day',
    nextAction: 'Verify ownership',
  },
  status: 'pending',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const sampleClaim: ClaimRecord = {
  id: 'clm_1',
  matchId: 'm_1',
  lostItemId: 'itm_lost_1',
  foundItemId: 'itm_found_1',
  itemTitle: 'Black Travel Pack',
  claimantId: 'uid_owner',
  claimantName: 'Owner',
  finderId: 'uid_finder',
  finderName: 'Finder',
  questions: [
    { id: 'q1', topic: 'lining', prompt: 'Describe the interior lining.' },
    { id: 'q2', topic: 'pocket', prompt: 'What is in the front pocket?' },
    { id: 'q3', topic: 'zipper', prompt: 'Describe any zipper charm.' },
  ],
  answers: ['Blue plaid', 'Notebook', 'Silver carabiner'],
  attemptCount: 1,
  maxAttempts: 3,
  locked: false,
  status: 'submitted',
  reviewerDecision: 'pending',
  history: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const sampleHub: RecoveryHub = {
  id: 'hub_1',
  name: 'Central Station Desk',
  address: '100 Main St',
  lat: 37.77,
  lng: -122.41,
  hours: '8am-8pm',
  contactInstructions: 'Ask for desk officer',
  staffEmails: ['staff@hub.org'],
  active: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const sampleRecovery: RecoveryRecord = {
  id: 'rec_1',
  claimId: 'clm_1',
  matchId: 'm_1',
  lostItemId: 'itm_lost_1',
  foundItemId: 'itm_found_1',
  itemTitle: 'Black Travel Pack',
  claimantId: 'uid_owner',
  finderId: 'uid_finder',
  hubId: 'hub_1',
  hubName: 'Central Station Desk',
  hubAddress: '100 Main St',
  handoverSlot: 'Tomorrow 3pm',
  coordinationNote: 'Front desk',
  contactShared: 'hub desk only',
  status: 'scheduled',
  auditTrail: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

function makeFakeSnapshot<T extends { id: string }>(data: T): QueryDocumentSnapshot {
  return {
    id: data.id,
    data: () => data,
  } as unknown as QueryDocumentSnapshot;
}

describe('dataService shared utilities', () => {
  it('generates unique prefixed identifiers', () => {
    const a = generateId('itm');
    const b = generateId('itm');
    expect(a).toMatch(/^itm_[a-f0-9]{16}$/);
    expect(b).toMatch(/^itm_[a-f0-9]{16}$/);
    expect(a).not.toBe(b);
  });

  it('detects Firestore missing-index errors across code and message forms', () => {
    expect(isMissingIndexError({ code: 'failed-precondition' })).toBe(true);
    expect(isMissingIndexError(new Error('The query requires an index.'))).toBe(true);
    expect(isMissingIndexError(new Error('Permission denied'))).toBe(false);
    expect(isMissingIndexError(null)).toBe(false);
  });

  it('converts timestamps (Timestamp-like, seconds, ISO string, null) to sortable ms', () => {
    expect(toSortableMs({ toMillis: () => 12345 })).toBe(12345);
    expect(toSortableMs({ seconds: 100 })).toBe(100_000);
    expect(toSortableMs('2026-01-01T00:00:00Z')).toBe(Date.parse('2026-01-01T00:00:00Z'));
    expect(toSortableMs('not-a-date')).toBe(0);
    expect(toSortableMs(undefined)).toBe(0);
  });

  it('deduplicates multiple Firestore query snapshot groups by document id', () => {
    type SimpleDoc = { id: string; label: string };
    const merged = mergeDocsById<SimpleDoc>(
      [
        makeFakeSnapshot({ id: 'a', label: 'first' }),
        makeFakeSnapshot({ id: 'b', label: 'second' }),
      ],
      [
        makeFakeSnapshot({ id: 'a', label: 'override' }),
        makeFakeSnapshot({ id: 'c', label: 'third' }),
      ]
    );
    expect(merged.map((d) => d.id)).toEqual(['a', 'b', 'c']);
    expect(merged[0]?.label).toBe('override');
  });
});

describe('Modular claim & recovery domain authorization guards', () => {
  it('blocks non-owner from initiating a claim and blocks non-claimant or locked claims from submitting', async () => {
    await expect(
      startOwnershipClaim({ match: sampleMatch, claimantId: 'uid_intruder', claimantName: 'X' })
    ).rejects.toThrow(/lost item/i);

    await expect(
      submitClaimAnswers({
        claim: sampleClaim,
        claimantId: 'uid_intruder',
        answers: ['a', 'b', 'c'],
      })
    ).rejects.toThrow(/only the claimant/i);

    await expect(
      submitClaimAnswers({
        claim: { ...sampleClaim, locked: true, attemptCount: 3 },
        claimantId: 'uid_owner',
        answers: ['a', 'b', 'c'],
      })
    ).rejects.toThrow(/locked/i);

    await expect(
      submitClaimAnswers({
        claim: { ...sampleClaim, status: 'approved' },
        claimantId: 'uid_owner',
        answers: ['a', 'b', 'c'],
      })
    ).rejects.toThrow(/finalized/i);
  });

  it('blocks non-finder from approving or rejecting a claim', async () => {
    await expect(
      reviewClaimDecision({
        claim: sampleClaim,
        reviewerId: 'uid_owner',
        decision: 'approved',
        reviewerNotes: 'Attempted unauthorized approval',
      })
    ).rejects.toThrow(/original found-item reporter/i);
  });

  it('enforces recovery scheduling, role-based state transitions, and no self-verification', async () => {
    await expect(
      scheduleRecoveryHandover({
        claim: { ...sampleClaim, status: 'submitted' },
        hub: sampleHub,
        handoverSlot: 'Tomorrow 3pm',
        coordinationNote: 'Desk',
        contactShared: 'None',
        actorId: 'uid_owner',
        actorRole: 'user',
      })
    ).rejects.toThrow(/approved/i);

    await expect(
      advanceRecoveryRecord({
        record: sampleRecovery,
        action: 'confirm_receipt',
        actorId: 'uid_owner',
        actorRole: 'user',
        note: 'Trying without hub role',
      })
    ).rejects.toThrow(/Recovery Hub staff/i);

    await expect(
      advanceRecoveryRecord({
        record: sampleRecovery,
        action: 'confirm_recovered',
        actorId: 'uid_finder',
        actorRole: 'user',
        note: 'Finder trying to confirm recovery',
      })
    ).rejects.toThrow(/verified owner/i);

    await expect(
      confirmRecoveryWithHandoverCode({
        record: sampleRecovery,
        rawCode: 'ABC-123',
        verifierId: 'uid_owner',
        verifierRole: 'user',
      })
    ).rejects.toThrow(/self-verify/i);
  });
});

describe('ReportItemPage helper utilities', () => {
  it('formats local datetime string and translates stage labels accurately', () => {
    expect(defaultDateTimeLocal()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(getStageLabel(false, null, false)).toContain('Gemini attribute extraction');
    expect(getStageLabel(true, 'analyzing_ai', true)).toContain('multimodal');
    expect(getStageLabel(true, 'analyzing_ai', false)).toContain('text-only');
    expect(getStageLabel(true, 'saving_firestore', true)).toContain('compressed photograph');
    expect(getStageLabel(true, 'scanning_matches', false)).toContain('potential matches');
  });

  it('parses ItemSubmissionError and Firestore JSON error payloads cleanly', () => {
    const authErr = parseSubmitError(
      new ItemSubmissionError('UNAUTHENTICATED', 'Sign in with Google.')
    );
    expect(authErr).toEqual({
      message: 'Sign in with Google.',
      code: 'UNAUTHENTICATED',
      canRetry: false,
    });

    const permErr = parseSubmitError(
      new Error(
        JSON.stringify({
          error: 'Missing or insufficient permissions.',
          operationType: 'write',
          path: 'items/itm_1',
        })
      )
    );
    expect(permErr.code).toBe('firestore/permission-denied');
    expect(permErr.canRetry).toBe(true);
  });
});
