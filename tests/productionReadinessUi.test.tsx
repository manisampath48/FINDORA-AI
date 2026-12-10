// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemRecord, RecoveryRecord } from '../src/types/findora';

const mockFetchUserItemsPaginated = vi.fn();
const mockFetchUserMatches = vi.fn();
const mockFetchUserNotifications = vi.fn();
const mockFetchUserClaims = vi.fn();
const mockConfirmRecoveryWithHandoverCode = vi.fn();

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'uid_user_01', displayName: 'Jordan Lee', email: 'jordan@example.com' },
    profile: { uid: 'uid_user_01', name: 'Jordan Lee', email: 'jordan@example.com', role: 'user' },
    isHubStaff: false,
    signOutUser: vi.fn(),
    saveFcmToken: vi.fn(),
  }),
}));

vi.mock('../src/contexts/LanguageContext', () => ({
  useLanguage: () => ({
    language: 'en',
    setLanguage: vi.fn(),
    t: (key: string) => key,
  }),
}));

vi.mock('../src/contexts/DetectiveAgentContext', () => ({
  useDetectiveAgent: () => ({
    lastMessage: '',
  }),
}));

vi.mock('../src/lib/firebase', () => ({
  isFcmConfigured: () => false,
  requestFcmToken: vi.fn(),
}));

vi.mock('../src/lib/dataService', () => ({
  fetchUserItemsPaginated: (...args: unknown[]) => mockFetchUserItemsPaginated(...args),
  fetchUserMatches: (...args: unknown[]) => mockFetchUserMatches(...args),
  fetchUserNotifications: (...args: unknown[]) => mockFetchUserNotifications(...args),
  fetchUserClaims: (...args: unknown[]) => mockFetchUserClaims(...args),
  fetchItemMedia: vi.fn(),
  fetchPrivateItemDetails: vi.fn(),
  runMatchingForItem: vi.fn(),
  updateItemStatus: vi.fn(),
  runMatchInvestigation: vi.fn(),
  startOwnershipClaim: vi.fn(),
  markNotificationRead: vi.fn(),
  submitClaimAnswers: vi.fn(),
  reviewClaimDecision: vi.fn(),
  confirmRecoveryWithHandoverCode: (...args: unknown[]) =>
    mockConfirmRecoveryWithHandoverCode(...args),
}));

vi.mock('../src/lib/apiClient', () => ({
  apiIssueHandoverCode: vi.fn(),
}));

import { AppShell } from '../src/components/AppShell';
import { HandoverCodePanel } from '../src/components/HandoverCodePanel';
import { ReportSuccessView } from '../src/components/report/ReportSuccessView';
import { ClaimsPage } from '../src/pages/ClaimsPage';
import { MatchesPage } from '../src/pages/MatchesPage';
import { MyReportsPage } from '../src/pages/MyReportsPage';
import { NotificationsPage } from '../src/pages/NotificationsPage';

const RAW_FIRESTORE_JSON_ERROR = new Error(
  JSON.stringify({
    error: 'Missing or insufficient permissions.',
    operationType: 'list',
    path: 'items',
    authInfo: {
      userId: 'uid_leak_check_777',
      email: 'sensitive.leak@example.com',
      emailVerified: true,
    },
  })
);

const sampleItem: ItemRecord = {
  id: 'itm_01',
  type: 'lost',
  reporterId: 'uid_user_01',
  reporterName: 'Jordan Lee',
  title: 'Navy Backpack',
  category: 'bags',
  description: 'Navy canvas commuter backpack.',
  hasPhoto: false,
  eventTime: '2026-12-08T10:00:00.000Z',
  locationArea: 'Central Station',
  approxLat: 37.77,
  approxLng: -122.42,
  distinctiveTraits: 'Brass buckle',
  extractedAttributes: {
    category: 'bags',
    colors: ['navy'],
    brand: 'Herschel',
    shape: 'backpack',
    materials: ['canvas'],
    marks: [],
    keywords: ['backpack'],
    summary: 'Navy canvas commuter backpack.',
    source: 'text-only',
    analyzedAt: '2026-12-08T10:05:00.000Z',
  },
  hasPrivateClue: true,
  status: 'open',
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
};

const sampleRecovery: RecoveryRecord = {
  id: 'rec_01',
  claimId: 'clm_01',
  matchId: 'm_01',
  lostItemId: 'itm_01',
  foundItemId: 'itm_02',
  itemTitle: 'Navy Backpack',
  claimantId: 'uid_owner_other',
  finderId: 'uid_user_01',
  hubId: 'hub_01',
  hubName: 'Central Hub',
  hubAddress: '100 Main St',
  handoverSlot: 'Tomorrow 2:00 PM',
  coordinationNote: 'Bring ID',
  contactShared: 'In-app only',
  status: 'scheduled',
  auditTrail: [],
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
};

describe('Production Readiness UI Regression Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('sanitizes raw Firestore JSON errors in MyReportsPage, MatchesPage, NotificationsPage, and HandoverCodePanel', async () => {
    mockFetchUserItemsPaginated.mockRejectedValueOnce(RAW_FIRESTORE_JSON_ERROR);
    const { unmount: unmountReports } = render(<MyReportsPage onNavigate={vi.fn()} />);
    const reportsAlert = await screen.findByRole('alert');
    expect(reportsAlert.textContent).toContain('Permission denied');
    expect(reportsAlert.textContent).not.toContain('sensitive.leak@example.com');
    expect(reportsAlert.textContent).not.toContain('uid_leak_check_777');
    unmountReports();

    mockFetchUserMatches.mockRejectedValueOnce(RAW_FIRESTORE_JSON_ERROR);
    const { unmount: unmountMatches } = render(<MatchesPage onNavigate={vi.fn()} />);
    const matchesAlert = await screen.findByRole('alert');
    expect(matchesAlert.textContent).toContain('Permission denied');
    expect(matchesAlert.textContent).not.toContain('sensitive.leak@example.com');
    unmountMatches();

    mockFetchUserNotifications.mockRejectedValueOnce(RAW_FIRESTORE_JSON_ERROR);
    const { unmount: unmountNotifs } = render(
      <NotificationsPage onNavigate={vi.fn()} onUnreadChange={vi.fn()} />
    );
    const notifsAlert = await screen.findByRole('alert');
    expect(notifsAlert.textContent).toContain('Permission denied');
    expect(notifsAlert.textContent).not.toContain('sensitive.leak@example.com');
    unmountNotifs();

    mockConfirmRecoveryWithHandoverCode.mockRejectedValueOnce(RAW_FIRESTORE_JSON_ERROR);
    render(
      <HandoverCodePanel
        record={sampleRecovery}
        currentUid="uid_user_01"
        currentRole="user"
        onRecovered={vi.fn()}
      />
    );
    const input = screen.getByPlaceholderText('handover.verifierPlaceholder');
    fireEvent.change(input, { target: { value: 'ABC-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'handover.verifyButton' }));
    const handoverAlert = await screen.findByRole('alert');
    expect(handoverAlert.textContent).toContain('Permission denied');
    expect(handoverAlert.textContent).not.toContain('sensitive.leak@example.com');
  });

  it('displays the post-save match scan warning note in ReportSuccessView when aiNote is provided', () => {
    render(
      <ReportSuccessView
        mode="lost"
        item={sampleItem}
        matchesCreated={0}
        aiNote='Your report was saved, but the initial match scan could not complete. Open My Reports and click "Scan Matches" to retry.'
        onNavigate={vi.fn()}
        onReset={vi.fn()}
      />
    );

    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Your report was saved');
    expect(status.textContent).toContain('Scan Matches');
    expect(screen.getByRole('button', { name: 'View in Lost Items' })).toBeInTheDocument();
  });

  it('renders an accessible PageSkeleton while ClaimsPage is loading', async () => {
    let resolveClaims!: (value: []) => void;
    mockFetchUserClaims.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveClaims = resolve;
      })
    );

    render(<ClaimsPage onNavigate={vi.fn()} />);

    const loadingStatus = screen.getByRole('status', { name: 'Loading content' });
    expect(loadingStatus).toHaveAttribute('aria-busy', 'true');

    resolveClaims([]);
    await waitFor(() => {
      expect(screen.getByText('No ownership claims yet')).toBeInTheDocument();
    });
  });

  it('keeps the AppShell top header wrappable on mobile viewports to prevent horizontal overflow', () => {
    render(
      <AppShell activeRoute="dashboard" onNavigate={vi.fn()} unreadCount={0}>
        <div>Dashboard content</div>
      </AppShell>
    );

    const header = screen.getByRole('banner');
    expect(header.className).toContain('flex-wrap');
    expect(header.className).toContain('sm:flex-nowrap');
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  });
});
