import type { ClaimRecord, ItemRecord, MatchRecord, RecoveryRecord } from '../types/findora';

export type CaseStageId = 'reported' | 'matched' | 'verifying' | 'handover' | 'recovered';

export const CASE_STAGES: CaseStageId[] = [
  'reported',
  'matched',
  'verifying',
  'handover',
  'recovered',
];

export function parseTimestampMs(value: unknown): number | null {
  if (!value) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === 'object') {
    const maybe = value as { toMillis?: () => number; seconds?: number };
    if (typeof maybe.toMillis === 'function') {
      const ms = maybe.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof maybe.seconds === 'number') {
      return maybe.seconds * 1000;
    }
  }
  return null;
}

/**
 * Derives the real 5-step lifecycle stage for a report based strictly on
 * actual Firestore item, match, claim, and recovery records.
 */
export function deriveCaseStage(
  item: Pick<ItemRecord, 'id' | 'status'>,
  matches: Pick<MatchRecord, 'lostItemId' | 'foundItemId' | 'status'>[] = [],
  claims: Pick<ClaimRecord, 'lostItemId' | 'foundItemId' | 'status'>[] = [],
  recoveryRecords: Pick<RecoveryRecord, 'lostItemId' | 'foundItemId' | 'status'>[] = []
): { stage: CaseStageId; stageIndex: number; isClosed: boolean } {
  const linkedRecoveries = recoveryRecords.filter(
    (r) => r.lostItemId === item.id || r.foundItemId === item.id
  );
  const linkedClaims = claims.filter(
    (c) => c.lostItemId === item.id || c.foundItemId === item.id
  );
  const linkedMatches = matches.filter(
    (m) => (m.lostItemId === item.id || m.foundItemId === item.id) && m.status !== 'dismissed'
  );

  const isClosed = item.status === 'closed';

  if (
    item.status === 'recovered' ||
    linkedRecoveries.some((r) => r.status === 'recovered')
  ) {
    return { stage: 'recovered', stageIndex: 4, isClosed };
  }

  if (
    item.status === 'approved' ||
    linkedClaims.some((c) => c.status === 'approved') ||
    linkedRecoveries.some((r) => r.status !== 'cancelled')
  ) {
    return { stage: 'handover', stageIndex: 3, isClosed };
  }

  if (
    item.status === 'claim_pending' ||
    linkedClaims.some((c) => c.status === 'questions_ready' || c.status === 'submitted' || c.status === 'locked') ||
    linkedMatches.some((m) => m.status === 'claim_submitted')
  ) {
    return { stage: 'verifying', stageIndex: 2, isClosed };
  }

  if (item.status === 'matched' || linkedMatches.length > 0) {
    return { stage: 'matched', stageIndex: 1, isClosed };
  }

  return { stage: 'reported', stageIndex: 0, isClosed };
}

export interface RealImpactStats {
  itemsRecovered: number;
  avgTimeToMatchHours: number | null;
  verificationPassRate: number | null;
  finalizedClaimsCount: number;
  hasAnyData: boolean;
}

/**
 * Computes real impact statistics exclusively from persisted records.
 * Returns hasAnyData=false when no real impact measurements exist yet so the UI
 * renders nothing instead of fake or zeroed placeholder statistics.
 */
export function computeImpactStats(params: {
  items: ItemRecord[];
  matches: MatchRecord[];
  claims: ClaimRecord[];
  recoveryRecords: RecoveryRecord[];
}): RealImpactStats {
  const recoveredIds = new Set<string>();
  for (const rec of params.recoveryRecords) {
    if (rec.status === 'recovered') {
      recoveredIds.add(rec.lostItemId || rec.id);
    }
  }
  for (const it of params.items) {
    if (it.status === 'recovered') {
      recoveredIds.add(it.id);
    }
  }
  const itemsRecovered = recoveredIds.size;

  // Average time to match (hours between item report creation & first match creation)
  const itemById = new Map(params.items.map((it) => [it.id, it]));
  const matchDurationsHours: number[] = [];
  for (const m of params.matches) {
    const matchCreated = parseTimestampMs(m.createdAt);
    if (matchCreated === null) continue;
    const item = itemById.get(m.lostItemId) ?? itemById.get(m.foundItemId);
    if (!item) continue;
    const itemCreated = parseTimestampMs(item.createdAt) ?? parseTimestampMs(item.eventTime);
    if (itemCreated === null) continue;
    const diffHours = (matchCreated - itemCreated) / 3_600_000;
    if (diffHours >= 0 && diffHours <= 24 * 365) {
      matchDurationsHours.push(diffHours);
    }
  }

  const avgTimeToMatchHours =
    matchDurationsHours.length > 0
      ? Math.round(
          (matchDurationsHours.reduce((sum, h) => sum + h, 0) / matchDurationsHours.length) * 10
        ) / 10
      : null;

  // Verification pass rate from real human-finalized claims
  const approvedCount = params.claims.filter((c) => c.status === 'approved').length;
  const rejectedCount = params.claims.filter((c) => c.status === 'rejected').length;
  const finalizedClaimsCount = approvedCount + rejectedCount;
  const verificationPassRate =
    finalizedClaimsCount > 0 ? Math.round((approvedCount / finalizedClaimsCount) * 100) : null;

  const hasAnyData =
    itemsRecovered > 0 || avgTimeToMatchHours !== null || verificationPassRate !== null;

  return {
    itemsRecovered,
    avgTimeToMatchHours,
    verificationPassRate,
    finalizedClaimsCount,
    hasAnyData,
  };
}

export function formatDurationHours(hours: number): string {
  if (hours < 1) {
    const mins = Math.max(1, Math.round(hours * 60));
    return `${mins} min`;
  }
  if (hours < 24) {
    return `${hours.toFixed(1)} hrs`;
  }
  const days = hours / 24;
  return `${days.toFixed(1)} days`;
}

export function getLatestAgentRunTimestamp(
  items: ItemRecord[],
  matches: MatchRecord[]
): string | null {
  let latestMs = -1;
  let latestIso: string | null = null;

  for (const item of items) {
    const iso = item.extractedAttributes?.analyzedAt;
    const ms = parseTimestampMs(iso);
    if (ms !== null && ms > latestMs) {
      latestMs = ms;
      latestIso = new Date(ms).toISOString();
    }
  }
  for (const m of matches) {
    const iso = m.investigation?.investigatedAt;
    const ms = parseTimestampMs(iso);
    if (ms !== null && ms > latestMs) {
      latestMs = ms;
      latestIso = new Date(ms).toISOString();
    }
  }

  return latestIso;
}
