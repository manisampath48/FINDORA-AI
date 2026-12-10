import fs from 'node:fs';
import path from 'node:path';
import React, { useState } from 'react';
import axe from 'axe-core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ClaimRecord,
  ItemRecord,
  MatchRecord,
  NotificationRecord,
  RecoveryHub,
  RecoveryRecord,
} from '../src/types/findora';

const mockFetchUserItemsPaginated = vi.fn();
const mockFetchUserMatches = vi.fn();
const mockFetchUserClaims = vi.fn();
const mockFetchUserNotifications = vi.fn();
const mockFetchRecoveryRecords = vi.fn();
const mockFetchNearbyOpenReports = vi.fn();
const mockFetchActiveHubs = vi.fn();
const mockFetchItemById = vi.fn();
const mockFetchPrivateItemDetails = vi.fn();
const mockFetchSearchableReports = vi.fn();
const mockFetchServiceHealth = vi.fn();

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      uid: 'uid_owner_1',
      email: 'owner@example.com',
      displayName: 'Priya Nair',
    },
    profile: {
      uid: 'uid_owner_1',
      name: 'Priya Nair',
      email: 'owner@example.com',
      role: 'user',
    },
    authReady: true,
    isHubStaff: false,
    signInWithGoogle: vi.fn(),
    signOutUser: vi.fn(),
    saveFcmToken: vi.fn(),
  }),
}));

vi.mock('../src/contexts/LanguageContext', () => ({
  useLanguage: () => ({
    language: 'en' as const,
    setLanguage: vi.fn(),
    t: (k: string) => k,
  }),
}));

vi.mock('../src/contexts/DetectiveAgentContext', () => ({
  useDetectiveAgent: () => ({
    currentStep: 'idle' as const,
    isActive: false,
    lastRunAt: null,
    lastMessage: 'Ready for matching analysis.',
    geminiConnected: true,
    syncFromRealTimestamps: vi.fn(),
  }),
}));

vi.mock('../src/lib/firebase', () => ({
  verifyFirestoreReady: vi.fn().mockResolvedValue(true),
  isMapsConfigured: () => false,
  getMapsMapId: () => '',
  isFcmConfigured: () => false,
  requestFcmToken: vi
    .fn()
    .mockResolvedValue({ status: 'unavailable', message: 'FCM not configured' }),
}));

vi.mock('../src/lib/apiClient', async () => {
  const actual =
    await vi.importActual<typeof import('../src/lib/apiClient')>('../src/lib/apiClient');
  return {
    ...actual,
    fetchServiceHealth: (...args: unknown[]) => mockFetchServiceHealth(...args),
  };
});

vi.mock('../src/lib/dataService', async () => {
  const actual =
    await vi.importActual<typeof import('../src/lib/dataService')>('../src/lib/dataService');
  return {
    ...actual,
    fetchUserItemsPaginated: (...args: unknown[]) => mockFetchUserItemsPaginated(...args),
    fetchUserMatches: (...args: unknown[]) => mockFetchUserMatches(...args),
    fetchUserClaims: (...args: unknown[]) => mockFetchUserClaims(...args),
    fetchUserNotifications: (...args: unknown[]) => mockFetchUserNotifications(...args),
    fetchRecoveryRecords: (...args: unknown[]) => mockFetchRecoveryRecords(...args),
    fetchNearbyOpenReports: (...args: unknown[]) => mockFetchNearbyOpenReports(...args),
    fetchActiveHubs: (...args: unknown[]) => mockFetchActiveHubs(...args),
    fetchItemById: (...args: unknown[]) => mockFetchItemById(...args),
    fetchPrivateItemDetails: (...args: unknown[]) => mockFetchPrivateItemDetails(...args),
    fetchSearchableReports: (...args: unknown[]) => mockFetchSearchableReports(...args),
  };
});

import { AppShell } from '../src/components/AppShell';
import { GlobalSearchModal } from '../src/components/GlobalSearchModal';
import { LandingPage } from '../src/pages/LandingPage';
import { DashboardPage } from '../src/pages/DashboardPage';
import { ReportItemPage } from '../src/pages/ReportItemPage';
import { MatchesPage } from '../src/pages/MatchesPage';
import { ClaimsPage } from '../src/pages/ClaimsPage';
import { MyReportsPage } from '../src/pages/MyReportsPage';
import { NotificationsPage } from '../src/pages/NotificationsPage';
import { RecoveryHubsPage } from '../src/pages/RecoveryHubsPage';

async function expectNoAxeViolations(container: HTMLElement) {
  const results = await axe.run(container, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    },
    rules: {
      // jsdom does not paint CSS/canvas pixels; color contrast is verified strictly
      // via exact W3C luminance ratios on parsed src/index.css tokens below.
      'color-contrast': { enabled: false },
    },
  });

  if (results.violations.length > 0) {
    const summary = results.violations
      .map(
        (v) =>
          `[${v.id}] (${v.impact}) ${v.help}: ${v.nodes
            .map((n) => `${n.target.join(' ')} — ${n.failureSummary}`)
            .join('; ')}`
      )
      .join('\n');
    throw new Error(
      `Expected 0 axe WCAG AA violations, found ${results.violations.length}:\n${summary}`
    );
  }
  expect(results.violations).toHaveLength(0);
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function parseCssThemeTokens(cssContent: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  const regex = /--color-([a-z0-9-]+)\s*:\s*(#[0-9A-Fa-f]{3,6})\s*;/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cssContent)) !== null) {
    const name = match[1];
    const value = match[2];
    if (name && value) {
      tokens[name] = value;
    }
  }
  return tokens;
}

const sampleItem: ItemRecord = {
  id: 'itm_a11y_1',
  type: 'lost',
  reporterId: 'uid_owner_1',
  reporterName: 'Priya Nair',
  title: 'Navy Leather Passport Holder',
  category: 'documents',
  description: 'Lost navy leather passport holder with brass corner clasp at Central Terminal.',
  eventTime: '2026-12-08T10:00:00.000Z',
  locationArea: 'Central Terminal Gate B',
  approxLat: 37.78,
  approxLng: -122.41,
  distinctiveTraits: 'Small brass clasp',
  extractedAttributes: {
    category: 'documents',
    colors: ['navy'],
    brand: 'unbranded',
    shape: 'rectangular holder',
    materials: ['leather'],
    marks: ['brass clasp'],
    keywords: ['passport', 'leather', 'navy'],
    summary: 'Navy leather passport holder with brass corner clasp.',
    source: 'text-only',
    analyzedAt: '2026-12-08T10:05:00.000Z',
  },
  hasPrivateClue: true,
  status: 'open',
  createdAt: '2026-12-08T10:05:00.000Z',
  updatedAt: '2026-12-08T10:05:00.000Z',
};

const sampleMatch: MatchRecord = {
  id: 'itm_a11y_1__itm_f_1',
  lostItemId: 'itm_a11y_1',
  foundItemId: 'itm_f_1',
  lostItemTitle: 'Navy Leather Passport Holder',
  foundItemTitle: 'Dark Blue Leather Travel Wallet',
  lostReporterId: 'uid_owner_1',
  foundReporterId: 'uid_finder_2',
  participantIds: ['uid_owner_1', 'uid_finder_2'],
  score: 84,
  breakdown: { similarity: 86, reasoning: 82, distance: 90, time: 76 },
  weights: { similarity: 0.4, reasoning: 0.3, distance: 0.15, time: 0.15 },
  evidence: {
    supporting: ['Category matches: documents', 'Material matches: leather'],
    conflicting: [],
    missing: ['Photo unavailable on lost report'],
    explanation: 'Strong category, material, and proximity alignment.',
    locationCompatibility: 'Within 0.4 km',
    timeCompatibility: 'Found 2 hours after loss',
    nextAction: 'Proceed to blind ownership verification.',
  },
  investigation: {
    recommendation: 'proceed_to_verification',
    rationale: 'Both listings share material, color family, and terminal location.',
    matchingTraits: ['Leather material', 'Central Terminal proximity'],
    conflictingTraits: [],
    investigatedAt: '2026-12-08T11:00:00.000Z',
  },
  status: 'pending',
  createdAt: '2026-12-08T10:30:00.000Z',
  updatedAt: '2026-12-08T11:00:00.000Z',
};

const sampleClaim: ClaimRecord = {
  id: 'clm_a11y_1',
  matchId: 'itm_a11y_1__itm_f_1',
  lostItemId: 'itm_a11y_1',
  foundItemId: 'itm_f_1',
  itemTitle: 'Navy Leather Passport Holder',
  claimantId: 'uid_owner_1',
  claimantName: 'Priya Nair',
  finderId: 'uid_finder_2',
  finderName: 'Karan Mehta',
  questions: [
    {
      id: 'q1',
      topic: 'Interior',
      prompt: 'Describe any stamp or card kept inside the inner sleeve.',
    },
    { id: 'q2', topic: 'Markings', prompt: 'Mention any initials or emblem on the back panel.' },
    {
      id: 'q3',
      topic: 'Context',
      prompt: 'Which gate or lounge were you near before noticing the loss?',
    },
  ],
  answers: [],
  attemptCount: 0,
  maxAttempts: 3,
  locked: false,
  reviewerDecision: 'pending',
  status: 'questions_ready',
  history: [
    {
      action: 'claim_created',
      actorId: 'uid_owner_1',
      at: '2026-12-08T12:00:00.000Z',
      note: '3 leak-checked verification questions generated.',
    },
  ],
  createdAt: '2026-12-08T12:00:00.000Z',
  updatedAt: '2026-12-08T12:00:00.000Z',
};

const sampleNotification: NotificationRecord = {
  id: 'notif_a11y_1',
  userId: 'uid_owner_1',
  matchId: 'itm_a11y_1__itm_f_1',
  eventType: 'match_found',
  title: 'Potential match discovered (84%)',
  body: 'A found leather travel wallet near Central Terminal matches your report.',
  linkPath: '/matches',
  read: false,
  dedupeKey: 'match_found:itm_a11y_1__itm_f_1',
  cooldownUntil: 1765200000000,
  createdAt: '2026-12-08T10:31:00.000Z',
  updatedAt: '2026-12-08T10:31:00.000Z',
};

const sampleHub: RecoveryHub = {
  id: 'hub_a11y_1',
  name: 'Central Terminal Recovery Desk',
  address: '100 Concourse Way, Desk A',
  lat: 37.78,
  lng: -122.41,
  hours: 'Mon–Sun 07:00–21:00',
  contactInstructions: 'Bring photo ID and your FINDORA handover code.',
  staffEmails: ['hub@findora.example'],
  active: true,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
};

const sampleRecovery: RecoveryRecord = {
  id: 'rec_a11y_1',
  claimId: 'clm_a11y_approved',
  matchId: 'itm_a11y_1__itm_f_1',
  lostItemId: 'itm_a11y_1',
  foundItemId: 'itm_f_1',
  itemTitle: 'Navy Leather Passport Holder',
  claimantId: 'uid_owner_1',
  finderId: 'uid_finder_2',
  hubId: 'hub_a11y_1',
  hubName: 'Central Terminal Recovery Desk',
  hubAddress: '100 Concourse Way, Desk A',
  handoverSlot: 'Tomorrow · 10:00 AM – 11:30 AM',
  coordinationNote: 'Arriving at Desk A at 10:15 AM.',
  contactShared: 'owner@example.com',
  status: 'scheduled',
  auditTrail: [
    {
      event: 'handover_scheduled',
      actorId: 'uid_owner_1',
      actorRole: 'user',
      at: '2026-12-08T13:00:00.000Z',
      note: 'Scheduled via FINDORA AI.',
    },
  ],
  createdAt: '2026-12-08T13:00:00.000Z',
  updatedAt: '2026-12-08T13:00:00.000Z',
};

describe('WCAG AA Accessibility Suite (axe-core, Contrast Ratios, Keyboard & Focus)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchUserItemsPaginated.mockResolvedValue({
      items: [sampleItem],
      lastDoc: null,
      hasMore: false,
    });
    mockFetchUserMatches.mockResolvedValue([sampleMatch]);
    mockFetchUserClaims.mockResolvedValue([sampleClaim]);
    mockFetchUserNotifications.mockResolvedValue([sampleNotification]);
    mockFetchRecoveryRecords.mockResolvedValue([sampleRecovery]);
    mockFetchNearbyOpenReports.mockResolvedValue([sampleItem]);
    mockFetchActiveHubs.mockResolvedValue([sampleHub]);
    mockFetchItemById.mockResolvedValue(sampleItem);
    mockFetchPrivateItemDetails.mockResolvedValue(null);
    mockFetchSearchableReports.mockResolvedValue([sampleItem]);
    mockFetchServiceHealth.mockResolvedValue({
      ok: true,
      geminiConfigured: true,
      mapsConfigured: true,
      timestamp: '2026-12-08T12:00:00.000Z',
    });
  });

  describe('Automated axe-core WCAG 2.1 AA audits across core views', () => {
    it('LandingPage has 0 axe violations, semantic landmarks, single h1, and skip link', async () => {
      const { container } = render(<LandingPage />);

      expect(container.querySelectorAll('h1')).toHaveLength(1);
      expect(container.querySelector('header')).toBeInTheDocument();
      expect(container.querySelector('nav')).toBeInTheDocument();
      expect(container.querySelector('main#main-content')).toBeInTheDocument();
      expect(container.querySelector('footer')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Skip to main content/i })).toHaveAttribute(
        'href',
        '#main-content'
      );

      await expectNoAxeViolations(container);
    });

    it('AppShell + DashboardPage has 0 axe violations, landmarks, single h1, and live agent status', async () => {
      const { container } = render(
        <AppShell activeRoute="dashboard" onNavigate={vi.fn()} unreadCount={1}>
          <DashboardPage onNavigate={vi.fn()} onUnreadChange={vi.fn()} />
        </AppShell>
      );

      expect((await screen.findAllByText(/Navy Leather Passport Holder/i)).length).toBeGreaterThan(
        0
      );
      await screen.findByRole('heading', { name: /nearby\.title/i });
      expect(container.querySelectorAll('h1')).toHaveLength(1);
      expect(container.querySelector('header')).toBeInTheDocument();
      expect(container.querySelector('nav')).toBeInTheDocument();
      expect(container.querySelector('main#main-content')).toBeInTheDocument();
      expect(container.querySelector('footer')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Skip to main content/i })).toHaveAttribute(
        'href',
        '#main-content'
      );

      await expectNoAxeViolations(container);
    });

    it('ReportItemPage has 0 axe violations and links field validation errors via aria-describedby', async () => {
      const { container } = render(
        <AppShell activeRoute="report-lost" onNavigate={vi.fn()} unreadCount={0}>
          <ReportItemPage mode="lost" onNavigate={vi.fn()} />
        </AppShell>
      );

      // Trigger validation errors
      fireEvent.click(screen.getByRole('button', { name: /Submit Lost Report/i }));

      const titleError = await screen.findByText(/Item name must be at least 3 characters/i);
      const titleInput = screen.getByLabelText(/Item Name \*/i);
      expect(titleInput).toHaveAttribute('aria-invalid', 'true');
      expect(titleInput).toHaveAttribute('aria-describedby', titleError.id);

      const descError = screen.getByText(/Description must be at least 10 characters/i);
      const descInput = screen.getByLabelText(/Public Description \*/i);
      expect(descInput).toHaveAttribute('aria-invalid', 'true');
      expect(descInput).toHaveAttribute('aria-describedby', descError.id);

      const areaError = screen.getByText(/General location area is required/i);
      const areaInput = screen.getByLabelText(/Public Area \/ Neighborhood/i);
      expect(areaInput).toHaveAttribute('aria-invalid', 'true');
      expect(areaInput).toHaveAttribute('aria-describedby', areaError.id);

      await expectNoAxeViolations(container);
    });

    it('MatchesPage (with EvidencePanel) has 0 axe violations', async () => {
      const { container } = render(
        <AppShell activeRoute="matches" onNavigate={vi.fn()} unreadCount={0}>
          <MatchesPage onNavigate={vi.fn()} />
        </AppShell>
      );

      expect(await screen.findByText(/Dark Blue Leather Travel Wallet/i)).toBeInTheDocument();
      await expectNoAxeViolations(container);
    });

    it('ClaimsPage has 0 axe violations with explicit labels for verification questions', async () => {
      const { container } = render(
        <AppShell activeRoute="claims" onNavigate={vi.fn()} unreadCount={0}>
          <ClaimsPage onNavigate={vi.fn()} />
        </AppShell>
      );

      expect(await screen.findByText(/Navy Leather Passport Holder/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Answer to question 1/i)).toBeInTheDocument();
      await expectNoAxeViolations(container);
    });

    it('NotificationsPage has 0 axe violations and icon+text unread indicators', async () => {
      const { container } = render(
        <AppShell activeRoute="notifications" onNavigate={vi.fn()} unreadCount={1}>
          <NotificationsPage onNavigate={vi.fn()} onUnreadChange={vi.fn()} />
        </AppShell>
      );

      expect(await screen.findByText(/Potential match discovered/i)).toBeInTheDocument();
      expect(screen.getByText('Unread')).toBeInTheDocument();
      await expectNoAxeViolations(container);
    });

    it('RecoveryHubsPage (with scheduling form and HandoverCodePanel) has 0 axe violations', async () => {
      mockFetchUserClaims.mockResolvedValueOnce([
        { ...sampleClaim, id: 'clm_sched_1', status: 'approved', reviewerDecision: 'approved' },
      ]);

      const { container } = render(
        <AppShell activeRoute="recovery" onNavigate={vi.fn()} unreadCount={0}>
          <RecoveryHubsPage />
        </AppShell>
      );

      expect(
        (await screen.findAllByText(/Central Terminal Recovery Desk/i)).length
      ).toBeGreaterThan(0);
      expect(screen.getByLabelText(/Select Recovery Hub/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/Suggested Handover Slot/i)).toBeInTheDocument();
      await expectNoAxeViolations(container);
    });

    it('MyReportsPage has 0 axe violations with filter controls and report cards', async () => {
      const { container } = render(
        <AppShell activeRoute="my-reports" onNavigate={vi.fn()} unreadCount={0}>
          <MyReportsPage onNavigate={vi.fn()} />
        </AppShell>
      );

      expect(
        await screen.findByRole('heading', { name: /Navy Leather Passport Holder/i })
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /All Reports/i })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      await expectNoAxeViolations(container);
    });
  });

  describe('Modal focus trapping, Escape handling, and focus return', () => {
    it('traps Tab/Shift+Tab inside GlobalSearchModal, closes on Escape, and restores focus to trigger', async () => {
      const ModalHarness: React.FC = () => {
        const [open, setOpen] = useState(false);
        return (
          <div>
            <button type="button" onClick={() => setOpen(true)}>
              Open Search Trigger
            </button>
            <GlobalSearchModal open={open} onClose={() => setOpen(false)} onNavigate={vi.fn()} />
          </div>
        );
      };

      const { container } = render(<ModalHarness />);
      const triggerBtn = screen.getByRole('button', { name: /Open Search Trigger/i });
      triggerBtn.focus();
      expect(document.activeElement).toBe(triggerBtn);

      fireEvent.click(triggerBtn);

      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveAttribute('aria-modal', 'true');

      // Initial focus moves to the search input inside the modal
      const searchInput = screen.getByRole('searchbox');
      await waitFor(() => expect(document.activeElement).toBe(searchInput));

      await expectNoAxeViolations(container);

      // Focus first focusable button (Close) and press Shift+Tab -> wraps to last focusable element
      const closeBtn = screen.getByRole('button', { name: 'search.close' });
      closeBtn.focus();
      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(closeBtn);

      // Press Tab from last focusable element -> wraps back to Close button
      fireEvent.keyDown(document, { key: 'Tab' });
      expect(document.activeElement).toBe(closeBtn);

      // Press Escape -> modal closes and focus returns to trigger button
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await waitFor(() => expect(document.activeElement).toBe(triggerBtn));
    });
  });

  describe('WCAG AA contrast ratios (>= 4.5:1) and reduced motion CSS verification', () => {
    const cssPath = path.resolve(process.cwd(), 'src/index.css');
    const cssText = fs.readFileSync(cssPath, 'utf8');
    const tokens = parseCssThemeTokens(cssText);

    it('enforces >= 4.5:1 contrast across all foreground/background token pairs (including muted gray, teal, and warning)', () => {
      const requireToken = (name: string): string => {
        const value = tokens[name];
        if (!value) {
          throw new Error(`Missing required CSS color token --color-${name}`);
        }
        return value;
      };

      const pairs: [string, string, string][] = [
        ['ink on surface', requireToken('ink'), requireToken('surface')],
        ['ink on canvas', requireToken('ink'), requireToken('canvas')],
        ['ink on surface-cool', requireToken('ink'), requireToken('surface-cool')],
        ['ink on surface-teal', requireToken('ink'), requireToken('surface-teal')],
        ['navy ink on primary teal button', requireToken('ink'), requireToken('teal')],
        ['navy ink on teal hover button', requireToken('ink'), requireToken('teal-hover')],
        ['navy warning-ink on warning-bg', requireToken('warning-ink'), requireToken('warning-bg')],
        ['navy warning-ink on warning amber', requireToken('warning-ink'), requireToken('warning')],
        ['muted gray on surface', requireToken('muted'), requireToken('surface')],
        ['muted gray on canvas', requireToken('muted'), requireToken('canvas')],
        ['muted gray on surface-cool', requireToken('muted'), requireToken('surface-cool')],
        ['muted gray on surface-teal', requireToken('muted'), requireToken('surface-teal')],
        ['teal-ink on surface', requireToken('teal-ink'), requireToken('surface')],
        ['teal-ink on surface-teal', requireToken('teal-ink'), requireToken('surface-teal')],
        ['blue-ink on surface', requireToken('blue-ink'), requireToken('surface')],
        ['blue-ink on surface-cool', requireToken('blue-ink'), requireToken('surface-cool')],
        ['error-text on surface', requireToken('error-text'), requireToken('surface')],
        ['error-text on error-bg', requireToken('error-text'), requireToken('error-bg')],
        ['white text on dark header/sidebar', '#F8FAFC', requireToken('sidebar')],
        ['slate-200 text on dark header input', '#E2E8F0', '#1E293B'],
        ['teal accent on dark sidebar', requireToken('teal'), requireToken('sidebar')],
      ];

      for (const [label, fg, bg] of pairs) {
        const ratio = contrastRatio(fg, bg);
        expect(ratio, `${label} (${fg} on ${bg}) was ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(
          4.5
        );
      }
    });

    it('never places white text on teal or warning backgrounds anywhere in src/', () => {
      const srcDir = path.resolve(process.cwd(), 'src');
      const violations: string[] = [];

      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else if (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) {
            const content = fs.readFileSync(full, 'utf8');
            const lines = content.split('\n');
            lines.forEach((line, idx) => {
              // Ignore ternary branches that keep bg-sidebar + text-white separate from bg-teal + text-ink
              const hasWhite = /\btext-white\b|\btext-\[#FFF/i.test(line);
              const hasTealOrWarning =
                /\bbg-(?:teal|warning|warning-bg|\[#19BCAF\]|\[#14A599\]|\[#F5A623\])\b/i.test(
                  line
                );
              if (hasWhite && hasTealOrWarning && !line.includes('?')) {
                violations.push(`${path.relative(srcDir, full)}:${idx + 1}: ${line.trim()}`);
              }
            });
          }
        }
      };

      walk(srcDir);
      expect(violations).toEqual([]);
    });

    it('defines prefers-reduced-motion: reduce and visible focus/skip-link styles in src/index.css', () => {
      expect(cssText).toMatch(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
      expect(cssText).toContain('.skip-to-content');
      expect(cssText).toContain('*:focus-visible');
    });
  });
});
