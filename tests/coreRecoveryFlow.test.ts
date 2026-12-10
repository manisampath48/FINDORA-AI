import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimRecord, MatchRecord, NotificationRecord } from '../src/types/findora';

// In-memory Firestore store simulating items, matches, claims, and notifications across two users
const docStore = new Map<string, Record<string, unknown>>();

const mockApiExtractAttributes = vi.fn();
const mockApiScoreMatch = vi.fn();
const mockApiGenerateVerificationQuestions = vi.fn();
const mockApiEvaluateAnswers = vi.fn();

let simulateMissingIndexOnce = false;

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');

  interface MockRef {
    path: string;
    collectionName?: string;
  }

  interface MockQuery {
    collectionName: string;
    filters: Array<{ field: string; op: string; value: unknown }>;
    hasOrderBy: boolean;
  }

  return {
    ...actual,
    doc: (_db: unknown, ...segments: string[]): MockRef => ({
      path: segments.join('/'),
      collectionName: segments[0],
    }),
    collection: (_db: unknown, name: string) => ({ collectionName: name }),
    where: (field: string, op: string, value: unknown) => ({ kind: 'where', field, op, value }),
    orderBy: (field: string, dir?: string) => ({ kind: 'orderBy', field, dir }),
    limit: (n: number) => ({ kind: 'limit', n }),
    startAfter: (c: unknown) => ({ kind: 'startAfter', c }),
    documentId: () => '__name__',
    query: (
      col: { collectionName: string },
      ...constraints: Array<{ kind: string; field?: string; op?: string; value?: unknown }>
    ): MockQuery => ({
      collectionName: col.collectionName,
      filters: constraints
        .filter((c) => c.kind === 'where')
        .map((c) => ({ field: String(c.field), op: String(c.op), value: c.value })),
      hasOrderBy: constraints.some((c) => c.kind === 'orderBy'),
    }),
    writeBatch: () => {
      const pending: Array<{ path: string; data: Record<string, unknown> }> = [];
      return {
        set: (ref: MockRef, data: Record<string, unknown>) => {
          pending.push({ path: ref.path, data });
        },
        commit: async () => {
          for (const op of pending) {
            docStore.set(op.path, { ...op.data });
          }
        },
      };
    },
    setDoc: async (ref: MockRef, data: Record<string, unknown>) => {
      docStore.set(ref.path, { ...data });
    },
    updateDoc: async (ref: MockRef, patch: Record<string, unknown>) => {
      const existing = docStore.get(ref.path) || {};
      docStore.set(ref.path, { ...existing, ...patch });
    },
    getDoc: async (ref: MockRef) => {
      const val = docStore.get(ref.path);
      return {
        exists: () => Boolean(val),
        data: () => val,
      };
    },
    getDocs: async (q: MockQuery) => {
      if (simulateMissingIndexOnce && q.hasOrderBy) {
        simulateMissingIndexOnce = false;
        const err = new Error('The query requires an index.');
        (err as { code?: string }).code = 'failed-precondition';
        throw err;
      }
      const prefix = `${q.collectionName}/`;
      const matched: Array<{ data: () => Record<string, unknown> }> = [];
      for (const [path, data] of docStore.entries()) {
        if (!path.startsWith(prefix)) continue;
        // Skip nested subcollections like items/{id}/private/details
        if (path.slice(prefix.length).includes('/')) continue;

        const passes = q.filters.every((f) => {
          const val = data[f.field];
          if (f.op === '==') return val === f.value;
          if (f.op === 'in' && Array.isArray(f.value)) return f.value.includes(val);
          if (f.op === 'array-contains' && Array.isArray(val)) return val.includes(f.value);
          return true;
        });
        if (passes) {
          matched.push({ data: () => data });
        }
      }
      return { docs: matched };
    },
    runTransaction: async (
      _db: unknown,
      fn: (tx: {
        get: (
          ref: MockRef
        ) => Promise<{ exists: () => boolean; data: () => Record<string, unknown> | undefined }>;
        set: (ref: MockRef, data: Record<string, unknown>) => void;
      }) => Promise<unknown>
    ) => {
      const tx = {
        get: async (ref: MockRef) => {
          const val = docStore.get(ref.path);
          return {
            exists: () => Boolean(val),
            data: () => val,
          };
        },
        set: (ref: MockRef, data: Record<string, unknown>) => {
          docStore.set(ref.path, { ...data });
        },
      };
      return fn(tx);
    },
    serverTimestamp: () => new Date().toISOString(),
  };
});

vi.mock('../src/lib/firebase', () => ({
  auth: {
    currentUser: null as Record<string, unknown> | null,
  },
  db: {},
}));

vi.mock('../src/lib/apiClient', () => ({
  apiExtractAttributes: (...args: unknown[]) => mockApiExtractAttributes(...args),
  apiScoreMatch: (...args: unknown[]) => mockApiScoreMatch(...args),
  apiInvestigateMatch: vi.fn(),
  apiGenerateVerificationQuestions: (...args: unknown[]) =>
    mockApiGenerateVerificationQuestions(...args),
  apiEvaluateAnswers: (...args: unknown[]) => mockApiEvaluateAnswers(...args),
  apiVerifyHandoverCode: vi.fn(),
}));

import {
  createItemReport,
  fetchUserMatches,
  fetchUserNotifications,
  reviewClaimDecision,
  startOwnershipClaim,
  submitClaimAnswers,
} from '../src/lib/dataService';
import { auth } from '../src/lib/firebase';
import { checkQuestionSetForLeaks } from '../server/leakGuard';
import { normalizeAttributes } from '../src/lib/matching';

function signInGoogleUser(uid: string, email: string) {
  (auth as { currentUser: unknown }).currentUser = {
    uid,
    email,
    emailVerified: true,
    isAnonymous: false,
    providerData: [{ providerId: 'google.com', email }],
  };
}

describe('Core End-to-End Recovery Flow', () => {
  beforeEach(() => {
    docStore.clear();
    vi.clearAllMocks();
    simulateMissingIndexOnce = false;
  });

  it('completes Google sign-in → lost report → found report → grounded match (Supporting/Conflicting/Missing) → verification questions → notifications', async () => {
    const lostTime = new Date(Date.now() - 4 * 3600_000).toISOString();
    const foundTime = new Date(Date.now() - 2 * 3600_000).toISOString();

    mockApiExtractAttributes
      .mockResolvedValueOnce({
        category: 'electronics',
        colors: ['black', 'silver'],
        brand: 'sony',
        shape: 'compact rectangular case',
        materials: ['matte plastic'],
        marks: ['scratched lid corner'],
        keywords: ['earbuds', 'sony', 'black', 'charging case'],
        summary: 'Black Sony wireless earbuds charging case with a scratched lid corner.',
        source: 'text-only',
        analyzedAt: new Date().toISOString(),
      })
      .mockResolvedValueOnce({
        category: 'electronics',
        colors: ['black'],
        brand: 'sony',
        shape: 'compact rectangular case',
        materials: ['matte plastic'],
        marks: [],
        keywords: ['earbuds', 'sony', 'black', 'case'],
        summary: 'Black Sony wireless earbuds case found near Central Station.',
        source: 'text-only',
        analyzedAt: new Date().toISOString(),
      });

    mockApiScoreMatch.mockResolvedValueOnce({
      reasoningScore: 86,
      explanation:
        'Same brand (Sony), color (black), category (electronics), and nearby transit area.',
    });

    const hiddenSecret = 'Red mountain sticker inside the charging lid';
    mockApiGenerateVerificationQuestions.mockResolvedValueOnce({
      questions: [
        {
          id: 'q1',
          topic: 'interior markings',
          prompt:
            'Describe any non-standard mark, engraving, or personal customization on the interior.',
        },
        {
          id: 'q2',
          topic: 'pairing details',
          prompt:
            'What Bluetooth device name or accessory detail is associated with these earbuds?',
        },
        {
          id: 'q3',
          topic: 'circumstances',
          prompt: 'Which gate or platform area were you near when you last used the case?',
        },
      ],
    });

    mockApiEvaluateAnswers.mockResolvedValueOnce({
      advisorySummary: 'Claimant provided concrete interior and context details for finder review.',
    });

    // 1. User A (Lost Owner) signs in with Google and files Lost Report
    signInGoogleUser('uid_owner_a', 'owner.a@example.com');
    const lostRes = await createItemReport({
      uid: 'uid_owner_a',
      reporterName: 'Asha Owner',
      formValues: {
        type: 'lost',
        title: 'Sony Matte Black Wireless Earbuds Case',
        category: 'electronics',
        description:
          'Lost my matte black Sony wireless earbuds charging case near Central Station.',
        eventTime: lostTime,
        locationArea: 'Central Station Concourse',
        exactAddress: 'Platform 3 Ticket Gate',
        lat: 37.7749,
        lng: -122.4194,
        distinctiveTraits: 'Scratched lid corner',
        hiddenDetail: hiddenSecret,
        privateNotes: 'Left during evening commute',
      },
      compressedImage: null,
      originalLanguage: 'en',
    });

    expect(lostRes.item.type).toBe('lost');
    expect(lostRes.matchesCreated).toBe(0);

    // 2. User B (Finder) signs in with Google and files matching Found Report
    signInGoogleUser('uid_finder_b', 'finder.b@example.com');
    const foundRes = await createItemReport({
      uid: 'uid_finder_b',
      reporterName: 'Rohan Finder',
      formValues: {
        type: 'found',
        title: 'Black Sony Earbuds Charging Case',
        category: 'electronics',
        description: 'Found a matte black Sony earbuds case on a bench inside Central Station.',
        eventTime: foundTime,
        locationArea: 'Central Station Concourse',
        exactAddress: 'Bench outside Platform 3',
        lat: 37.7751,
        lng: -122.4192,
        distinctiveTraits: '',
        hiddenDetail: hiddenSecret,
        privateNotes: 'Kept safe in backpack',
      },
      compressedImage: null,
      originalLanguage: 'en',
    });

    expect(foundRes.item.type).toBe('found');
    expect(foundRes.matchesCreated).toBe(1);

    // 3. Verify grounded match has Supporting, Conflicting, and Missing evidence arrays
    const ownerMatches: MatchRecord[] = await fetchUserMatches('uid_owner_a');
    expect(ownerMatches).toHaveLength(1);
    const match = ownerMatches[0];
    if (!match) {
      throw new Error('Expected at least one match');
    }
    expect(match.score).toBeGreaterThanOrEqual(70);
    expect(match.evidence.supporting.length).toBeGreaterThan(0);
    expect(Array.isArray(match.evidence.conflicting)).toBe(true);
    expect(Array.isArray(match.evidence.missing)).toBe(true);
    // Found report omitted marks while lost report had marks -> grounded missing signal
    expect(match.evidence.missing.length).toBeGreaterThan(0);

    // 4. Verify BOTH Owner A and Finder B received deduplicated match_found notifications
    const ownerNotifsAfterMatch: NotificationRecord[] = await fetchUserNotifications('uid_owner_a');
    const finderNotifsAfterMatch: NotificationRecord[] =
      await fetchUserNotifications('uid_finder_b');
    expect(ownerNotifsAfterMatch.some((n) => n.eventType === 'match_found')).toBe(true);
    expect(finderNotifsAfterMatch.some((n) => n.eventType === 'match_found')).toBe(true);

    // 5. Owner A starts ownership verification claim -> 3 leak-checked questions generated
    signInGoogleUser('uid_owner_a', 'owner.a@example.com');
    const claim: ClaimRecord = await startOwnershipClaim({
      match,
      claimantId: 'uid_owner_a',
      claimantName: 'Asha Owner',
    });

    expect(claim.questions).toHaveLength(3);
    const leakAudit = checkQuestionSetForLeaks(claim.questions, [hiddenSecret]);
    expect(leakAudit.passed).toBe(true);
    expect(leakAudit.violations).toHaveLength(0);

    const finderNotifsAfterClaim = await fetchUserNotifications('uid_finder_b');
    expect(finderNotifsAfterClaim.some((n) => n.eventType === 'new_claim')).toBe(true);

    // 6. Owner A submits verification answers -> Finder B receives status_change notification
    const submittedClaim = await submitClaimAnswers({
      claim,
      claimantId: 'uid_owner_a',
      answers: [
        'There is a small red mountain sticker stuck inside the lid.',
        'Paired as Asha-WF1000.',
        'Dropped near Platform 3 ticket gate around 5pm.',
      ],
    });
    expect(submittedClaim.status).toBe('submitted');
    expect(submittedClaim.attemptCount).toBe(1);

    const finderNotifsAfterAnswers = await fetchUserNotifications('uid_finder_b');
    expect(finderNotifsAfterAnswers.some((n) => n.eventType === 'status_change')).toBe(true);

    // 7. Finder B performs human review approval -> Owner A receives claim_approved notification
    signInGoogleUser('uid_finder_b', 'finder.b@example.com');
    const approvedClaim = await reviewClaimDecision({
      claim: submittedClaim,
      reviewerId: 'uid_finder_b',
      decision: 'approved',
      reviewerNotes: 'Red mountain sticker inside the lid matches exactly.',
    });
    expect(approvedClaim.status).toBe('approved');
    expect(approvedClaim.reviewerDecision).toBe('approved');

    const ownerNotifsFinal = await fetchUserNotifications('uid_owner_a');
    expect(ownerNotifsFinal.some((n) => n.eventType === 'claim_approved')).toBe(true);
  });

  it('normalizes edge-case attributes safely within Firestore security rule bounds', () => {
    const normalized = normalizeAttributes({
      category: 'electronics',
      brand: '!!!',
      shape: '   ',
      colors: ['A'.repeat(120), 'navy'],
      materials: ['M'.repeat(120)],
      marks: ['K'.repeat(200)],
      keywords: ['W'.repeat(120)],
      summary: 'S'.repeat(600),
      source: 'text-only',
      analyzedAt: new Date().toISOString(),
    });

    expect(normalized.brand).toBe('unknown');
    expect(normalized.shape).toBe('unspecified');
    expect((normalized.colors[0] ?? '').length).toBeLessThanOrEqual(40);
    expect((normalized.materials[0] ?? '').length).toBeLessThanOrEqual(60);
    expect((normalized.marks[0] ?? '').length).toBeLessThanOrEqual(100);
    expect((normalized.keywords[0] ?? '').length).toBeLessThanOrEqual(60);
    expect(normalized.summary.length).toBeLessThanOrEqual(400);
  });

  it('falls back cleanly when Firestore reports a missing composite index (failed-precondition)', async () => {
    docStore.set('matches/m_low', {
      id: 'm_low',
      participantIds: ['uid_x', 'uid_y'],
      score: 52,
    });
    docStore.set('matches/m_high', {
      id: 'm_high',
      participantIds: ['uid_x', 'uid_y'],
      score: 88,
    });

    simulateMissingIndexOnce = true;
    const matches = await fetchUserMatches('uid_x');
    expect(matches.map((m) => m.id)).toEqual(['m_high', 'm_low']);

    docStore.set('notifications/n_old', {
      id: 'n_old',
      userId: 'uid_x',
      createdAt: '2026-01-01T10:00:00.000Z',
    });
    docStore.set('notifications/n_new', {
      id: 'n_new',
      userId: 'uid_x',
      createdAt: '2026-01-02T10:00:00.000Z',
    });

    simulateMissingIndexOnce = true;
    const notifs = await fetchUserNotifications('uid_x');
    expect(notifs.map((n) => n.id)).toEqual(['n_new', 'n_old']);
  });
});
