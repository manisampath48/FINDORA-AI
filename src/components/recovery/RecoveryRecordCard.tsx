import React from 'react';
import { CalendarClock, CheckCircle2, PackageCheck, ShieldCheck } from 'lucide-react';
import { HandoverCodePanel } from '../HandoverCodePanel';
import type { RecoveryRecord } from '../../types/findora';

export interface RecoveryRecordCardProps {
  record: RecoveryRecord;
  currentUid?: string;
  isHubStaff: boolean;
  busy: boolean;
  onAdvance: (
    record: RecoveryRecord,
    action: 'confirm_receipt' | 'confirm_release' | 'confirm_recovered'
  ) => void;
  onRecovered: (updated: RecoveryRecord) => void;
}

/**
 * Presentational chain-of-custody card displaying handover coordination details,
 * one-time handover code controls, role-scoped workflow actions, and audit history.
 */
export const RecoveryRecordCard: React.FC<RecoveryRecordCardProps> = ({
  record: rec,
  currentUid,
  isHubStaff,
  busy,
  onAdvance,
  onRecovered,
}) => {
  const isClaimant = currentUid === rec.claimantId;

  return (
    <article className="findora-card p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border pb-3">
        <div>
          <p className="text-xs text-muted">
            Hub: <strong className="text-ink">{rec.hubName}</strong> · Slot: {rec.handoverSlot}
          </p>
          <h4 className="text-base font-bold text-ink">{rec.itemTitle}</h4>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold ${
            rec.status === 'recovered'
              ? 'bg-surface-teal border border-teal/35 text-teal-ink'
              : 'bg-surface-cool border border-border-cool text-blue-ink'
          }`}
        >
          {rec.status === 'recovered' ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <CalendarClock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>Status: {rec.status.replace(/_/g, ' ')}</span>
        </span>
      </div>

      <div className="bg-surface-cool/55 border border-border-cool rounded-xl p-4 text-xs space-y-1">
        <p className="font-semibold text-ink">Authorized Coordination Details</p>
        <p className="text-ink">Hub Address: {rec.hubAddress}</p>
        <p className="text-ink">Shared Contact: {rec.contactShared}</p>
        <p className="text-muted">Notes: {rec.coordinationNote}</p>
      </div>

      {currentUid && (
        <HandoverCodePanel
          record={rec}
          currentUid={currentUid}
          currentRole={isHubStaff ? 'hubStaff' : 'user'}
          onRecovered={onRecovered}
        />
      )}

      <div className="flex flex-wrap items-center gap-3">
        {isHubStaff && rec.status === 'scheduled' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAdvance(rec, 'confirm_receipt')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sidebar hover:bg-sidebar-hover text-white text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            Hub Staff: Confirm Item Receipt
          </button>
        )}
        {isHubStaff && rec.status === 'received_at_hub' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAdvance(rec, 'confirm_release')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sidebar hover:bg-sidebar-hover text-white text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
          >
            <PackageCheck className="w-4 h-4" aria-hidden="true" />
            Hub Staff: Confirm Release to Owner
          </button>
        )}
        {isClaimant && rec.status !== 'recovered' && rec.status !== 'cancelled' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAdvance(rec, 'confirm_recovered')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal hover:bg-teal-hover text-ink text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            Owner: Confirm Item Recovered
          </button>
        )}
      </div>

      <details className="pt-2 border-t border-border/80 text-xs text-muted">
        <summary className="cursor-pointer font-medium text-ink">
          Custody Audit History ({rec.auditTrail.length})
        </summary>
        <ul className="mt-2 space-y-1.5 pl-2">
          {rec.auditTrail.map((entry, idx) => (
            <li key={idx} className="font-mono text-[11px] tabular-nums">
              {new Date(entry.at).toLocaleString()} · [{entry.actorRole}] {entry.event} —{' '}
              {entry.note}
            </li>
          ))}
        </ul>
      </details>
    </article>
  );
};
