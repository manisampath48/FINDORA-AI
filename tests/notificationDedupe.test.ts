import { beforeEach, describe, expect, it, vi } from 'vitest';

const notificationStore = new Map<string, Record<string, unknown>>();

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');

  interface MockRef {
    path: string;
  }

  return {
    ...actual,
    doc: (_db: unknown, ...segments: string[]): MockRef => ({
      path: segments.join('/'),
    }),
    runTransaction: async (
      _db: unknown,
      fn: (tx: {
        get: (ref: MockRef) => Promise<{
          exists: () => boolean;
          data: () => Record<string, unknown> | undefined;
        }>;
        set: (ref: MockRef, data: Record<string, unknown>) => void;
      }) => Promise<unknown>
    ) => {
      const tx = {
        get: async (ref: MockRef) => {
          const val = notificationStore.get(ref.path);
          return {
            exists: () => Boolean(val),
            data: () => val,
          };
        },
        set: (ref: MockRef, data: Record<string, unknown>) => {
          notificationStore.set(ref.path, { ...data });
        },
      };
      return fn(tx);
    },
    serverTimestamp: () => 'SERVER_TIMESTAMP',
  };
});

vi.mock('../src/lib/firebase', () => ({
  auth: { currentUser: { uid: 'uid_owner_1' } },
  db: {},
}));

import { createDeduplicatedNotification } from '../src/lib/dataService';

describe('Notification Deduplication', () => {
  beforeEach(() => {
    notificationStore.clear();
  });

  it('creates strictly one notification when the exact same event is triggered twice', async () => {
    const payload = {
      userId: 'uid_owner_1',
      matchId: 'itm_lost1__itm_found2',
      eventType: 'match_found' as const,
      title: 'Potential match (86%) for Sony Earbuds',
      body: 'Strong brand, color, and location match.',
      linkPath: '/matches',
    };

    const first = await createDeduplicatedNotification(payload);
    const second = await createDeduplicatedNotification(payload);

    expect(first.written).toBe(true);
    expect(second.written).toBe(false);
    expect(first.dedupeKey).toBe(second.dedupeKey);
    expect(notificationStore.size).toBe(1);

    const stored = notificationStore.get(`notifications/${first.dedupeKey}`);
    expect(stored).toBeDefined();
    expect(stored?.read).toBe(false);
    expect(stored?.eventType).toBe('match_found');
  });

  it('allows distinct notifications for different event types or different users on the same match', async () => {
    const matchAlertOwner = await createDeduplicatedNotification({
      userId: 'uid_owner_1',
      matchId: 'itm_lost1__itm_found2',
      eventType: 'match_found',
      title: 'Match found',
      body: 'Check match details.',
      linkPath: '/matches',
    });
    const matchAlertFinder = await createDeduplicatedNotification({
      userId: 'uid_finder_2',
      matchId: 'itm_lost1__itm_found2',
      eventType: 'match_found',
      title: 'Match found',
      body: 'Check match details.',
      linkPath: '/matches',
    });
    const claimAlertFinder = await createDeduplicatedNotification({
      userId: 'uid_finder_2',
      matchId: 'itm_lost1__itm_found2',
      eventType: 'new_claim',
      title: 'New ownership claim',
      body: 'Claimant initiated verification.',
      linkPath: '/claims',
    });

    expect(matchAlertOwner.written).toBe(true);
    expect(matchAlertFinder.written).toBe(true);
    expect(claimAlertFinder.written).toBe(true);
    expect(notificationStore.size).toBe(3);
  });
});
