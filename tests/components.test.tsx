import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimRecord, ItemRecord } from '../src/types/findora';

const mockCreateItemReport = vi.fn();
const mockFetchUserClaims = vi.fn();
const mockSubmitClaimAnswers = vi.fn();
const mockReviewClaimDecision = vi.fn();
const mockFetchPrivateItemDetails = vi.fn();

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      uid: 'uid_claimant_01',
      email: 'asha@example.com',
      displayName: 'Asha Owner',
    },
    profile: {
      uid: 'uid_claimant_01',
      name: 'Asha Owner',
      email: 'asha@example.com',
      role: 'user',
    },
    authReady: true,
    isHubStaff: false,
  }),
}));

vi.mock('../src/contexts/LanguageContext', () => ({
  useLanguage: () => ({
    language: 'en' as const,
    setLanguage: vi.fn(),
    t: (k: string) => k,
  }),
}));

vi.mock('../src/lib/firebase', () => ({
  verifyFirestoreReady: vi.fn().mockResolvedValue(true),
  isMapsConfigured: () => false,
  getMapsMapId: () => '',
  isFcmConfigured: () => false,
}));

vi.mock('../src/lib/dataService', async () => {
  const actual =
    await vi.importActual<typeof import('../src/lib/dataService')>('../src/lib/dataService');
  return {
    ...actual,
    createItemReport: (...args: unknown[]) => mockCreateItemReport(...args),
    fetchUserClaims: (...args: unknown[]) => mockFetchUserClaims(...args),
    submitClaimAnswers: (...args: unknown[]) => mockSubmitClaimAnswers(...args),
    reviewClaimDecision: (...args: unknown[]) => mockReviewClaimDecision(...args),
    fetchPrivateItemDetails: (...args: unknown[]) => mockFetchPrivateItemDetails(...args),
  };
});

import { EvidencePanel } from '../src/components/EvidencePanel';
import { ProtectedRoute } from '../src/components/ProtectedRoute';
import { ReportItemPage } from '../src/pages/ReportItemPage';
import { ClaimsPage } from '../src/pages/ClaimsPage';
import { ApiClientError } from '../src/lib/apiClient';

function makeClaim(overrides: Partial<ClaimRecord> = {}): ClaimRecord {
  return {
    id: 'clm_lock_test_1',
    matchId: 'itm_l1__itm_f1',
    lostItemId: 'itm_l1',
    foundItemId: 'itm_f1',
    itemTitle: 'Black Sony Wireless Earbuds',
    claimantId: 'uid_claimant_01',
    claimantName: 'Asha Owner',
    finderId: 'uid_finder_02',
    finderName: 'Rohan Finder',
    questions: [
      { id: 'q1', topic: 'Interior Detail', prompt: 'Describe any mark inside the charging case.' },
      {
        id: 'q2',
        topic: 'Device Name',
        prompt: 'What Bluetooth pairing name appears on connection?',
      },
      {
        id: 'q3',
        topic: 'Location Context',
        prompt: 'Where exactly did you last use the earbuds?',
      },
    ],
    answers: [],
    attemptCount: 2,
    maxAttempts: 3,
    locked: false,
    reviewerDecision: 'pending',
    status: 'questions_ready',
    history: [
      {
        action: 'claim_created',
        actorId: 'uid_claimant_01',
        at: '2026-12-08T12:00:00.000Z',
        note: '3 leak-checked verification questions generated.',
      },
    ],
    createdAt: '2026-12-08T12:00:00.000Z',
    updatedAt: '2026-12-08T12:00:00.000Z',
    ...overrides,
  };
}

describe('UI Components (ReportForm, ProtectedRoute, EvidencePanel, Verification Lockout)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('ReportItemPage (ReportForm validation)', () => {
    it('blocks submission and displays field errors when required inputs are empty or invalid', async () => {
      render(<ReportItemPage mode="lost" onNavigate={vi.fn()} />);

      fireEvent.click(screen.getByRole('button', { name: /Submit Lost Report/i }));

      expect(
        await screen.findByText(/Item name must be at least 3 characters/i)
      ).toBeInTheDocument();
      expect(screen.getByText(/Description must be at least 10 characters/i)).toBeInTheDocument();
      expect(screen.getByText(/General location area is required/i)).toBeInTheDocument();
      expect(mockCreateItemReport).not.toHaveBeenCalled();
    });

    it('submits cleanly when valid report fields are provided', async () => {
      const savedItem: ItemRecord = {
        id: 'itm_created_1',
        type: 'lost',
        reporterId: 'uid_claimant_01',
        reporterName: 'Asha Owner',
        title: 'Black Sony Wireless Earbuds',
        category: 'electronics',
        description: 'Lost matte black Sony earbuds case near Central Station north gate.',
        eventTime: new Date(Date.now() - 3600_000).toISOString(),
        locationArea: 'Central Station North',
        approxLat: 37.77,
        approxLng: -122.42,
        distinctiveTraits: 'Small scuff on hinge',
        extractedAttributes: {
          category: 'electronics',
          colors: ['black'],
          brand: 'sony',
          shape: 'oval case',
          materials: ['plastic'],
          marks: ['scuff on hinge'],
          keywords: ['sony', 'earbuds'],
          summary: 'Black Sony earbuds case with light hinge scuff.',
          source: 'text-only',
          analyzedAt: new Date().toISOString(),
        },
        hasPrivateClue: false,
        status: 'open',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      mockCreateItemReport.mockResolvedValueOnce({
        item: savedItem,
        matchesCreated: 1,
      });

      render(<ReportItemPage mode="lost" onNavigate={vi.fn()} />);

      fireEvent.change(screen.getByLabelText(/Item Name \*/i), {
        target: { value: 'Black Sony Wireless Earbuds' },
      });
      fireEvent.change(screen.getByLabelText(/Public Description \*/i), {
        target: { value: 'Lost matte black Sony earbuds case near Central Station north gate.' },
      });
      fireEvent.change(screen.getByLabelText(/Public Area \/ Neighborhood/i), {
        target: { value: 'Central Station North' },
      });

      fireEvent.click(screen.getByRole('button', { name: /Submit Lost Report/i }));

      await waitFor(() => expect(mockCreateItemReport).toHaveBeenCalledTimes(1));
      expect(await screen.findByText(/Lost item report saved/i)).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: /Inspect Potential Matches/i })
      ).toBeInTheDocument();
    });
  });

  describe('ProtectedRoute redirect behavior', () => {
    it('renders loading fallback while authentication state is initializing', () => {
      render(
        <ProtectedRoute
          isAuthenticated={false}
          isLoading={true}
          loadingFallback={<div>Checking session...</div>}
          unauthenticatedFallback={<div>Sign in with Google</div>}
        >
          <div>Private Dashboard</div>
        </ProtectedRoute>
      );

      expect(screen.getByText('Checking session...')).toBeInTheDocument();
      expect(screen.queryByText('Private Dashboard')).not.toBeInTheDocument();
      expect(screen.queryByText('Sign in with Google')).not.toBeInTheDocument();
    });

    it('redirects unauthenticated users to the sign-in landing view', () => {
      render(
        <ProtectedRoute
          isAuthenticated={false}
          isLoading={false}
          loadingFallback={<div>Checking session...</div>}
          unauthenticatedFallback={<div>Sign in with Google</div>}
        >
          <div>Private Dashboard</div>
        </ProtectedRoute>
      );

      expect(screen.getByText('Sign in with Google')).toBeInTheDocument();
      expect(screen.queryByText('Private Dashboard')).not.toBeInTheDocument();
    });

    it('renders protected children once authenticated', () => {
      render(
        <ProtectedRoute
          isAuthenticated={true}
          isLoading={false}
          loadingFallback={<div>Checking session...</div>}
          unauthenticatedFallback={<div>Sign in with Google</div>}
        >
          <div>Private Dashboard</div>
        </ProtectedRoute>
      );

      expect(screen.getByText('Private Dashboard')).toBeInTheDocument();
      expect(screen.queryByText('Sign in with Google')).not.toBeInTheDocument();
    });
  });

  describe('EvidencePanel', () => {
    it('renders grounded Supporting, Conflicting, and Missing evidence with ownership disclaimer', () => {
      render(
        <EvidencePanel
          score={76}
          breakdown={{ similarity: 80, reasoning: 75, distance: 90, time: 60 }}
          weights={{ similarity: 0.4, reasoning: 0.3, distance: 0.15, time: 0.15 }}
          evidence={{
            supporting: ['Category matches: electronics', 'Shared color attributes: black'],
            conflicting: ['Brand conflict: Sony vs Bose'],
            missing: ['Neither report includes a photo'],
            explanation: 'Strong location and color match; brand conflict requires human review.',
            locationCompatibility: 'Within 1.2 km',
            timeCompatibility: 'Found 3 hours after loss',
            nextAction: 'Run Investigation Agent for human review.',
          }}
        />
      );

      expect(screen.getByText(/Supporting \(2\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Conflicting \(1\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Missing \(1\)/i)).toBeInTheDocument();
      expect(screen.getByText(/never proof of ownership/i)).toBeInTheDocument();
      expect(screen.getByText(/Brand conflict: Sony vs Bose/i)).toBeInTheDocument();
    });

    it('renders clean empty indicators when no conflicts or missing details exist', () => {
      render(
        <EvidencePanel
          score={92}
          breakdown={{ similarity: 95, reasoning: 92, distance: 100, time: 90 }}
          weights={{ similarity: 0.4, reasoning: 0.3, distance: 0.15, time: 0.15 }}
          evidence={{
            supporting: ['Category matches: electronics'],
            conflicting: [],
            missing: [],
            explanation: 'High alignment across category, color, brand, and location.',
            locationCompatibility: 'Within 0.3 km',
            timeCompatibility: 'Found 1 hour after loss',
            nextAction: 'Proceed to verification.',
          }}
        />
      );

      expect(screen.getByText(/No conflicting fields detected/i)).toBeInTheDocument();
      expect(screen.getByText(/All primary comparison attributes present/i)).toBeInTheDocument();
    });
  });

  describe('ClaimsPage (verification attempts lockout)', () => {
    it('locks the claim automatically on the 3rd verification attempt and removes submission controls', async () => {
      const claimAtAttempt2 = makeClaim({ attemptCount: 2, maxAttempts: 3, locked: false });
      const lockedClaim = makeClaim({
        attemptCount: 3,
        maxAttempts: 3,
        locked: true,
        status: 'locked',
        answers: ['Red sticker inside', 'Asha-Sony', 'Platform 3 gate'],
      });

      mockFetchUserClaims.mockResolvedValueOnce([claimAtAttempt2]);
      mockSubmitClaimAnswers.mockResolvedValueOnce(lockedClaim);

      render(<ClaimsPage onNavigate={vi.fn()} />);

      expect(await screen.findByText(/Black Sony Wireless Earbuds/i)).toBeInTheDocument();
      expect(screen.getByText(/2\/3/)).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText(/Answer to question 1/i), {
        target: { value: 'Red sticker inside' },
      });
      fireEvent.change(screen.getByLabelText(/Answer to question 2/i), {
        target: { value: 'Asha-Sony' },
      });
      fireEvent.change(screen.getByLabelText(/Answer to question 3/i), {
        target: { value: 'Platform 3 gate' },
      });

      fireEvent.click(screen.getByRole('button', { name: /Submit Verification Answers/i }));

      await waitFor(() => expect(mockSubmitClaimAnswers).toHaveBeenCalledTimes(1));

      expect(await screen.findByText(/Locked \(3\/3 Attempts\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Maximum 3 verification attempts reached/i)).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /Submit Verification Answers/i })
      ).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Answer to question 1/i)).not.toBeInTheDocument();
    });
  });

  it('surfaces typed API errors cleanly on server failure responses', () => {
    const err = new ApiClientError('GEMINI_SETUP_REQUIRED', 'Gemini key missing', 503);
    expect(err.code).toBe('GEMINI_SETUP_REQUIRED');
    expect(err.status).toBe(503);
    expect(err.message).toBe('Gemini key missing');
  });
});
