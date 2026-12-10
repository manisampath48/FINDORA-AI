import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchRecord, RecoveryRecord } from '../src/types/findora';

const mockBatchSet = vi.fn();
const mockBatchCommit = vi.fn();
const mockGetDocs = vi.fn();
const mockGetDoc = vi.fn();
const mockSetDoc = vi.fn();
const mockUpdateDoc = vi.fn();

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');
  return {
    ...actual,
    writeBatch: () => ({
      set: mockBatchSet,
      commit: mockBatchCommit,
    }),
    doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
    collection: (_db: unknown, name: string) => ({ name }),
    query: (...args: unknown[]) => ({ args }),
    where: (...args: unknown[]) => ({ args }),
    limit: (n: number) => ({ n }),
    getDoc: (...args: unknown[]) => mockGetDoc(...args),
    getDocs: (...args: unknown[]) => mockGetDocs(...args),
    setDoc: (...args: unknown[]) => mockSetDoc(...args),
    updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
    serverTimestamp: () => 'SERVER_TIMESTAMP',
  };
});

const mockGetIdToken = vi.fn();

vi.mock('../src/lib/firebase', () => ({
  auth: {
    currentUser: {
      uid: 'uid_owner_01',
      email: 'owner@example.com',
      emailVerified: true,
      isAnonymous: false,
      providerData: [{ providerId: 'google.com', email: 'owner@example.com' }],
      getIdToken: (...args: unknown[]) => mockGetIdToken(...args),
    },
  },
  db: {},
}));

import { createApiRouter, jsonBodyErrorHandler } from '../server/routes';
import { ApiClientError, apiIssueHandoverCode, fetchServiceHealth } from '../src/lib/apiClient';
import {
  confirmRecoveryWithHandoverCode,
  createItemReport,
  startOwnershipClaim,
} from '../src/lib/dataService';
import { toUserSafeMessage } from '../src/lib/errors';
import { formatFirestoreConsoleDiagnostic, OperationType } from '../src/lib/firestoreErrors';

function startTestServer(): Promise<{ server: http.Server; baseUrl: string }> {
  const app = express();
  app.use(express.json({ limit: '1kb' }));
  app.use(jsonBodyErrorHandler);
  app.use('/api', createApiRouter());

  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function closeTestServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function makeSampleMatch(status: MatchRecord['status']): MatchRecord {
  return {
    id: 'm_01',
    lostItemId: 'itm_lost_01',
    foundItemId: 'itm_found_01',
    lostReporterId: 'uid_owner_01',
    foundReporterId: 'uid_finder_01',
    participantIds: ['uid_owner_01', 'uid_finder_01'],
    lostItemTitle: 'Silver Laptop',
    foundItemTitle: 'Silver MacBook',
    score: 84,
    breakdown: { similarity: 88, reasoning: 82, distance: 90, time: 75 },
    weights: { similarity: 0.35, reasoning: 0.3, distance: 0.2, time: 0.15 },
    evidence: {
      supporting: ['Same category'],
      conflicting: [],
      missing: [],
      explanation: 'Strong category and attribute overlap.',
      locationCompatibility: 'Same area (0.2 km)',
      timeCompatibility: 'Found 2 hours after last seen',
      nextAction: 'Proceed to ownership verification',
    },
    status,
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
  };
}

function makeSampleRecoveryRecord(status: RecoveryRecord['status']): RecoveryRecord {
  return {
    id: 'rec_01',
    claimId: 'clm_01',
    matchId: 'm_01',
    lostItemId: 'itm_lost_01',
    foundItemId: 'itm_found_01',
    itemTitle: 'Silver Laptop',
    claimantId: 'uid_owner_01',
    finderId: 'uid_finder_01',
    hubId: 'hub_01',
    hubName: 'Central Hub',
    hubAddress: '100 Main St',
    handoverSlot: 'Tomorrow 2:00 PM',
    coordinationNote: 'Bring ID',
    contactShared: 'In-app only',
    status,
    auditTrail: [],
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
  };
}

describe('Production Readiness Regression Suite', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetIdToken.mockResolvedValue('valid-firebase-token');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe('1. Express JSON body error hardening (no HTML stack traces)', () => {
    it('returns structured JSON 400 INVALID_JSON on malformed JSON without leaking HTML or stack traces', async () => {
      const { server, baseUrl } = await startTestServer();
      try {
        const res = await originalFetch(`${baseUrl}/api/ai/extract-attributes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{not valid json',
        });

        const rawText = await res.text();
        expect(res.status).toBe(400);
        expect(res.headers.get('content-type')).toContain('application/json');
        expect(rawText).not.toContain('<!DOCTYPE');
        expect(rawText).not.toContain('<pre>');
        expect(rawText).not.toContain('body-parser');
        expect(rawText).not.toContain('node_modules');
        expect(JSON.parse(rawText)).toEqual({
          error: 'INVALID_JSON',
          message: 'Malformed JSON request body.',
        });
      } finally {
        await closeTestServer(server);
      }
    });

    it('returns structured JSON 413 PAYLOAD_TOO_LARGE on oversized payloads', async () => {
      const { server, baseUrl } = await startTestServer();
      try {
        const res = await originalFetch(`${baseUrl}/api/ai/extract-attributes`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: 'x'.repeat(2048) }),
        });

        const rawText = await res.text();
        expect(res.status).toBe(413);
        expect(res.headers.get('content-type')).toContain('application/json');
        expect(rawText).not.toContain('<!DOCTYPE');
        expect(JSON.parse(rawText)).toEqual({
          error: 'PAYLOAD_TOO_LARGE',
          message: 'Request payload exceeds the 4 MB maximum size.',
        });
      } finally {
        await closeTestServer(server);
      }
    });
  });

  describe('2. Client API timeout & offline network resilience', () => {
    it('wraps offline fetch failures in a retryable 503 NETWORK_ERROR ApiClientError', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

      await expect(apiIssueHandoverCode('rec_network_fail')).rejects.toMatchObject({
        name: 'ApiClientError',
        code: 'NETWORK_ERROR',
        status: 503,
        retryable: true,
      });
    });

    it('wraps aborted/timed-out requests in a retryable 504 REQUEST_TIMEOUT ApiClientError', async () => {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      globalThis.fetch = vi.fn().mockRejectedValue(abortErr);

      try {
        await apiIssueHandoverCode('rec_timeout');
        expect.fail('Expected apiIssueHandoverCode to reject with REQUEST_TIMEOUT');
      } catch (err) {
        expect(err).toBeInstanceOf(ApiClientError);
        expect((err as ApiClientError).code).toBe('REQUEST_TIMEOUT');
        expect((err as ApiClientError).status).toBe(504);
        expect((err as ApiClientError).retryable).toBe(true);
      }
    });

    it('returns an offline fallback object from fetchServiceHealth instead of throwing', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('NetworkError'));

      const health = await fetchServiceHealth(200);
      expect(health).toEqual({
        ok: false,
        geminiConfigured: false,
        mapsConfigured: false,
        fcmConfigured: false,
      });
    });
  });

  describe('3. Post-save match scan failure never causes duplicate report retries', () => {
    it('returns the saved report with an aiNote warning when runMatchingForItem fails after batch.commit()', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          attributes: {
            category: 'electronics',
            colors: ['silver'],
            brand: 'Apple',
            shape: 'laptop',
            materials: ['aluminum'],
            marks: [],
            keywords: ['laptop'],
            summary: 'Silver Apple laptop.',
            source: 'text-only',
            analyzedAt: new Date().toISOString(),
          },
        }),
      } as Response);

      mockBatchCommit.mockResolvedValue(undefined);
      // Simulate Firestore outage during post-save candidate match scan
      mockGetDocs.mockRejectedValue(new Error('Firestore temporarily unavailable'));

      const res = await createItemReport({
        uid: 'uid_owner_01',
        reporterName: 'Owner User',
        formValues: {
          type: 'lost',
          title: 'Silver MacBook Pro 14',
          category: 'electronics',
          description: 'Lost my silver MacBook Pro 14 near the library study tables.',
          eventTime: new Date(Date.now() - 3600_000).toISOString(),
          locationArea: 'Campus Library',
          exactAddress: 'Level 2 North Study Area',
          lat: 37.7749,
          lng: -122.4194,
          distinctiveTraits: 'Small scratch on lid',
          hiddenDetail: 'Sticker under trackpad',
          privateNotes: '',
        },
      });

      expect(mockBatchCommit).toHaveBeenCalledTimes(1);
      expect(res.item.title).toBe('Silver MacBook Pro 14');
      expect(res.matchesCreated).toBe(0);
      expect(res.aiNote).toContain('Scan Matches');
      expect(warnSpy).toHaveBeenCalled();
    });
  });

  describe('4. Duplicate claim and finalized recovery fail-fast guards', () => {
    it('blocks duplicate or closed-match claim creation with 409 CLAIM_ALREADY_EXISTS', async () => {
      for (const status of ['claim_submitted', 'resolved', 'dismissed'] as const) {
        await expect(
          startOwnershipClaim({
            match: makeSampleMatch(status),
            claimantId: 'uid_owner_01',
            claimantName: 'Owner User',
          })
        ).rejects.toMatchObject({
          code: 'CLAIM_ALREADY_EXISTS',
          statusCode: 409,
        });
      }
      expect(mockSetDoc).not.toHaveBeenCalled();
      expect(mockGetDoc).not.toHaveBeenCalled();
    });

    it('blocks handover OTP verification on already recovered or cancelled records with 409 RECOVERY_FINALIZED', async () => {
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy;

      for (const status of ['recovered', 'cancelled'] as const) {
        await expect(
          confirmRecoveryWithHandoverCode({
            record: makeSampleRecoveryRecord(status),
            rawCode: 'ABC-123',
            verifierId: 'uid_finder_01',
            verifierRole: 'user',
          })
        ).rejects.toMatchObject({
          code: 'RECOVERY_FINALIZED',
          statusCode: 409,
        });
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(mockUpdateDoc).not.toHaveBeenCalled();
    });
  });

  describe('5. Safe error message redaction for raw Firestore JSON payloads', () => {
    it('never leaks userId, email, or raw JSON from handleFirestoreError payloads', () => {
      const rawPermissionJson = JSON.stringify({
        error: 'Missing or insufficient permissions.',
        operationType: 'list',
        path: 'claims',
        authInfo: {
          userId: 'uid_secret_999',
          email: 'private.user@example.com',
        },
      });
      const safePermission = toUserSafeMessage(new Error(rawPermissionJson), 'Fallback message');
      expect(safePermission).toContain('Permission denied');
      expect(safePermission).not.toContain('uid_secret_999');
      expect(safePermission).not.toContain('private.user@example.com');
      expect(safePermission).not.toContain('{');

      const rawUnexpectedJson = JSON.stringify({
        uid: 'uid_secret_999',
        email: 'private.user@example.com',
      });
      const safeFallback = toUserSafeMessage(new Error(rawUnexpectedJson), 'Fallback message');
      expect(safeFallback).toBe('Fallback message');
      expect(safeFallback).not.toContain('private.user@example.com');
    });

    it('redacts user email, userId, and providerInfo from production browser console diagnostics', () => {
      const sampleErrInfo = {
        error: 'Missing or insufficient permissions.',
        operationType: OperationType.LIST,
        path: 'claims',
        authInfo: {
          userId: 'uid_secret_999',
          email: 'private.user@example.com',
          emailVerified: true,
          isAnonymous: false,
          tenantId: null,
          providerInfo: [{ providerId: 'google.com', email: 'private.user@example.com' }],
        },
      };

      const prodDiag = JSON.stringify(formatFirestoreConsoleDiagnostic(sampleErrInfo, false));
      expect(prodDiag).not.toContain('private.user@example.com');
      expect(prodDiag).not.toContain('uid_secret_999');
      expect(prodDiag).toContain('"authenticated":true');
      expect(prodDiag).toContain('"path":"claims"');

      const devDiag = JSON.stringify(formatFirestoreConsoleDiagnostic(sampleErrInfo, true));
      expect(devDiag).toContain('uid_secret_999');
    });

    it('enforces NODE_ENV=production during npm run build and Node >=22 in package.json', () => {
      const pkg = JSON.parse(
        fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
      ) as {
        engines?: { node?: string };
        scripts?: { build?: string; start?: string };
      };
      expect(pkg.scripts?.build).toBe('NODE_ENV=production vite build');
      expect(pkg.scripts?.start).toBe('node server.ts');
      expect(pkg.engines?.node).toBe('>=22.0.0');
    });
  });
});
