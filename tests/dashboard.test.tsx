import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LanguageProvider } from '../src/contexts/LanguageContext';

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'uid_test_1', displayName: 'Arjun Rao', email: 'arjun@example.com' },
    profile: { id: 'uid_test_1', name: 'Arjun Rao', email: 'arjun@example.com', role: 'user' },
    isHubStaff: false,
    loading: false,
    authError: null,
    signInWithGoogle: vi.fn(),
    signOutUser: vi.fn(),
    clearAuthError: vi.fn(),
  }),
}));

vi.mock('../src/lib/dataService', () => ({
  fetchUserItemsPaginated: vi.fn().mockResolvedValue({ items: [], lastDoc: null, hasMore: false }),
  fetchUserMatches: vi.fn().mockResolvedValue([]),
  fetchUserClaims: vi.fn().mockResolvedValue([]),
  fetchUserNotifications: vi.fn().mockResolvedValue([]),
  fetchRecoveryRecords: vi.fn().mockResolvedValue([]),
  fetchNearbyOpenReports: vi.fn().mockResolvedValue([]),
}));

vi.mock('../src/lib/apiClient', () => ({
  fetchServiceHealth: vi.fn().mockResolvedValue({
    ok: true,
    geminiConfigured: true,
    mapsConfigured: true,
    mapsMapIdConfigured: false,
    fcmConfigured: false,
  }),
}));

import { DashboardPage } from '../src/pages/DashboardPage';

describe('DashboardPage Layout After Removing Detective Agent & Getting Started', () => {
  it('renders Welcome Back greeting and KPI summary without Detective Agent or Getting Started sections', async () => {
    render(
      <LanguageProvider>
        <DashboardPage onNavigate={vi.fn()} onUnreadChange={vi.fn()} />
      </LanguageProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Arjun Rao/i)).toBeInTheDocument();
    });

    // Detective Agent section must be completely absent
    expect(screen.queryByText(/Detective Agent/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Gemini Connected/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Last run:/i)).not.toBeInTheDocument();

    // Getting Started section must be completely absent
    expect(screen.queryByText(/Getting Started/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Report a lost or found item/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Review a potential match/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Answer an ownership verification/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Complete a verified handover/i)).not.toBeInTheDocument();

    // Core KPI metrics remain intact
    expect(screen.getByLabelText(/Account summary metrics/i)).toBeInTheDocument();
  });
});
