import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LanguageProvider } from '../src/contexts/LanguageContext';
import { CaseProgressStepper, deriveCaseStage } from '../src/components/CaseProgressStepper';
import { GettingStartedChecklist } from '../src/components/GettingStartedChecklist';
import { ImpactStatsPanel } from '../src/components/ImpactStatsPanel';
import { computeImpactStats } from '../src/lib/analytics';
import type { ClaimRecord, ItemRecord, MatchRecord, RecoveryRecord } from '../src/types/findora';

function makeItem(overrides: Partial<ItemRecord> = {}): ItemRecord {
  return {
    id: 'itm_1',
    type: 'lost',
    reporterId: 'user_1',
    reporterName: 'Asha',
    title: 'Navy Backpack',
    category: 'bags',
    description: 'Navy waterproof backpack lost at central transit concourse.',
    eventTime: '2026-12-08T10:00:00.000Z',
    locationArea: 'Central Station',
    approxLat: 37.77,
    approxLng: -122.42,
    distinctiveTraits: 'Silver zipper pull',
    extractedAttributes: {
      category: 'bags',
      colors: ['navy'],
      brand: 'unknown',
      shape: 'backpack',
      materials: ['nylon'],
      marks: ['silver zipper'],
      keywords: ['backpack'],
      summary: 'Navy nylon backpack.',
      source: 'text-only',
      analyzedAt: '2026-12-08T10:05:00.000Z',
    },
    hasPrivateClue: false,
    status: 'open',
    createdAt: '2026-12-08T10:05:00.000Z',
    updatedAt: '2026-12-08T10:05:00.000Z',
    ...overrides,
  };
}

describe('deriveCaseStage & CaseProgressStepper', () => {
  it('derives all 5 lifecycle stages accurately from real records', () => {
    const item = makeItem();

    expect(deriveCaseStage(item).stage).toBe('reported');

    expect(
      deriveCaseStage(item, [{ lostItemId: 'itm_1', foundItemId: 'itm_2', status: 'pending' }])
        .stage
    ).toBe('matched');

    expect(
      deriveCaseStage(
        item,
        [{ lostItemId: 'itm_1', foundItemId: 'itm_2', status: 'claim_submitted' }],
        [{ lostItemId: 'itm_1', foundItemId: 'itm_2', status: 'questions_ready' }]
      ).stage
    ).toBe('verifying');

    expect(
      deriveCaseStage(
        item,
        [{ lostItemId: 'itm_1', foundItemId: 'itm_2', status: 'claim_submitted' }],
        [{ lostItemId: 'itm_1', foundItemId: 'itm_2', status: 'approved' }]
      ).stage
    ).toBe('handover');

    expect(
      deriveCaseStage(
        item,
        [],
        [],
        [{ lostItemId: 'itm_1', foundItemId: 'itm_2', status: 'recovered' }]
      ).stage
    ).toBe('recovered');
  });

  it('renders all 5 stage labels with icons and marks active step with aria-current="step"', () => {
    render(
      <LanguageProvider>
        <CaseProgressStepper currentStage="verifying" />
      </LanguageProvider>
    );

    expect(screen.getByText('Reported')).toBeInTheDocument();
    expect(screen.getByText('Matched')).toBeInTheDocument();
    expect(screen.getByText('Verifying')).toBeInTheDocument();
    expect(screen.getByText('Handover')).toBeInTheDocument();
    expect(screen.getByText('Recovered')).toBeInTheDocument();

    const activeStep = screen.getByText('Verifying').closest('li');
    expect(activeStep).toHaveAttribute('aria-current', 'step');

    const reportedStep = screen.getByText('Reported').closest('li');
    expect(reportedStep).not.toHaveAttribute('aria-current');
  });

  it('displays Closed indicator when item is closed', () => {
    render(
      <LanguageProvider>
        <CaseProgressStepper currentStage="reported" isClosed />
      </LanguageProvider>
    );
    expect(screen.getByText('Closed')).toBeInTheDocument();
  });
});

describe('Real-data GettingStartedChecklist & ImpactStatsPanel', () => {
  it('hides GettingStartedChecklist completely once all 4 real steps are completed', () => {
    const item = makeItem({ status: 'recovered' });
    const match = {
      id: 'm1',
      lostItemId: 'itm_1',
      foundItemId: 'itm_2',
      status: 'resolved',
      investigation: {
        matchingTraits: ['navy'],
        conflictingTraits: [],
        recommendation: 'proceed_to_verification',
        rationale: 'Matches',
        investigatedAt: '2026-12-08T11:00:00.000Z',
      },
    } as unknown as MatchRecord;
    const claim = {
      id: 'c1',
      lostItemId: 'itm_1',
      foundItemId: 'itm_2',
      answers: ['a', 'b', 'c'],
      status: 'approved',
    } as unknown as ClaimRecord;
    const recovery = {
      id: 'r1',
      lostItemId: 'itm_1',
      foundItemId: 'itm_2',
      status: 'recovered',
    } as unknown as RecoveryRecord;

    const { container } = render(
      <LanguageProvider>
        <GettingStartedChecklist
          items={[item]}
          matches={[match]}
          claims={[claim]}
          recoveryRecords={[recovery]}
          onNavigate={vi.fn()}
        />
      </LanguageProvider>
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing for ImpactStatsPanel when no real impact data exists yet', () => {
    const emptyStats = computeImpactStats({
      items: [],
      matches: [],
      claims: [],
      recoveryRecords: [],
    });
    expect(emptyStats.hasAnyData).toBe(false);

    const { container } = render(
      <LanguageProvider>
        <ImpactStatsPanel stats={emptyStats} />
      </LanguageProvider>
    );
    expect(container.firstChild).toBeNull();
  });

  it('computes real impact metrics when recovered items, matches, and finalized claims exist', () => {
    const item = makeItem({ createdAt: '2026-12-08T10:00:00.000Z', status: 'recovered' });
    const match = {
      id: 'm1',
      lostItemId: 'itm_1',
      foundItemId: 'itm_2',
      createdAt: '2026-12-08T12:00:00.000Z',
      status: 'resolved',
    } as unknown as MatchRecord;
    const claims = [
      { id: 'c1', status: 'approved' },
      { id: 'c2', status: 'approved' },
      { id: 'c3', status: 'rejected' },
    ] as unknown as ClaimRecord[];
    const recovery = {
      id: 'r1',
      lostItemId: 'itm_1',
      status: 'recovered',
    } as unknown as RecoveryRecord;

    const stats = computeImpactStats({
      items: [item],
      matches: [match],
      claims,
      recoveryRecords: [recovery],
    });

    expect(stats.hasAnyData).toBe(true);
    expect(stats.itemsRecovered).toBe(1);
    expect(stats.avgTimeToMatchHours).toBe(2);
    expect(stats.verificationPassRate).toBe(67);
  });
});
