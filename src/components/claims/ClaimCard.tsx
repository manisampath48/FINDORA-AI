import React from 'react';
import { CheckCircle2, Clock, Loader2, Lock, ShieldAlert, XCircle } from 'lucide-react';
import { LIMITS } from '../../lib/validation';
import type { ClaimRecord, PrivateItemDetails } from '../../types/findora';
import type { AppRoute } from '../AppShell';

export interface ClaimCardProps {
  claim: ClaimRecord;
  currentUid: string | undefined;
  draft: [string, string, string];
  privateClue: PrivateItemDetails | null;
  reviewNote: string;
  busy: boolean;
  hasError: boolean;
  onDraftChange: (claimId: string, next: [string, string, string]) => void;
  onReviewNoteChange: (claimId: string, value: string) => void;
  onSubmitAnswers: (claim: ClaimRecord) => void;
  onDecision: (claim: ClaimRecord, decision: 'approved' | 'rejected') => void;
  onNavigate: (page: AppRoute) => void;
}

const ClaimStatusBadge: React.FC<{ status: ClaimRecord['status'] }> = ({ status }) => {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-surface-teal border border-teal/35 text-teal-ink text-xs font-semibold">
        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
        Approved by Reporter
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-error-bg border border-error/40 text-error-text text-xs font-semibold">
        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
        Rejected by Reporter
      </span>
    );
  }
  if (status === 'locked') {
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-warning-bg border border-warning-border text-warning-ink text-xs font-semibold">
        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
        Locked (3/3 Attempts)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-surface-cool border border-border-cool text-blue-ink text-xs font-semibold">
      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
      {status === 'questions_ready' ? 'Awaiting Claimant Answers' : 'Pending Finder Review'}
    </span>
  );
};

/**
 * Renders a single ownership verification claim card with claimant answer inputs,
 * finder-only private clue reveal, human review controls, and audit trail.
 */
export const ClaimCard: React.FC<ClaimCardProps> = ({
  claim,
  currentUid,
  draft,
  privateClue,
  reviewNote,
  busy,
  hasError,
  onDraftChange,
  onReviewNoteChange,
  onSubmitAnswers,
  onDecision,
  onNavigate,
}) => {
  const isClaimant = currentUid === claim.claimantId;
  const isFinder = currentUid === claim.finderId;
  const isFinal = claim.status === 'approved' || claim.status === 'rejected';

  return (
    <article className="findora-card p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-1">
          <p className="text-xs text-muted">
            {isClaimant
              ? 'Role: Claimant (Lost Owner)'
              : 'Role: Original Reporter (Finder Reviewer)'}{' '}
            · Attempts:{' '}
            <span className="font-mono tabular-nums font-semibold text-ink">
              {claim.attemptCount}/{claim.maxAttempts}
            </span>
          </p>
          <h3 className="text-base font-bold text-ink">{claim.itemTitle}</h3>
        </div>

        <div className="flex items-center gap-2">
          <ClaimStatusBadge status={claim.status} />
        </div>
      </div>

      {/* Finder's Private Hidden Clue (Strictly ONLY rendered to the original finder) */}
      {isFinder && (
        <div className="rounded-xl bg-sidebar text-white p-4 text-xs space-y-1">
          <div className="flex items-center gap-2 font-semibold text-teal">
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Your Protected Private Clue (Hidden from Claimant)</span>
          </div>
          <p className="text-slate-200 leading-relaxed">
            {privateClue?.hiddenDetail ||
              'No hidden clue was entered on this report; compare the claimant answers against your personal knowledge of the found item.'}
          </p>
        </div>
      )}

      {/* 3 Non-Revealing Questions & Answers */}
      <div className="space-y-4">
        {claim.questions.map((q, idx) => (
          <div key={q.id} className="border border-border rounded-xl p-4 bg-canvas/65 space-y-2">
            <p className="text-xs font-medium text-muted">
              Question {idx + 1} · {q.topic}
            </p>

            {isClaimant && !isFinal && !claim.locked ? (
              <>
                <label
                  htmlFor={`claim-${claim.id}-q-${idx}`}
                  className="block text-sm font-medium text-ink"
                >
                  <span className="sr-only">Answer to question {idx + 1}: </span>
                  {q.prompt}
                </label>
                <textarea
                  id={`claim-${claim.id}-q-${idx}`}
                  rows={2}
                  maxLength={LIMITS.ANSWER_MAX}
                  value={draft[idx] ?? ''}
                  onChange={(e) => {
                    const next: [string, string, string] = [...draft];
                    next[idx] = e.target.value;
                    onDraftChange(claim.id, next);
                  }}
                  placeholder="Enter specific details only the owner would know..."
                  aria-invalid={hasError}
                  aria-describedby={hasError ? 'claims-error-alert' : undefined}
                  className="findora-input w-full px-3 py-2 text-sm"
                />
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-ink">{q.prompt}</p>
                <div className="bg-surface border border-border rounded-xl p-3 text-sm text-ink">
                  {claim.answers[idx] ? (
                    claim.answers[idx]
                  ) : (
                    <span className="text-muted">Not answered yet.</span>
                  )}
                </div>
              </>
            )}
          </div>
        ))}
      </div>

      {/* Advisory AI Summary (strictly advisory, never auto-approves) */}
      {claim.evaluationNotes && (
        <div className="rounded-xl border border-border-cool bg-surface-cool/55 p-4 text-xs space-y-1">
          <div className="flex items-center gap-2 font-semibold text-ink">
            <ShieldAlert className="w-4 h-4 text-blue-ink" aria-hidden="true" />
            <span>AI Advisory Briefing (Human Final Decision Required)</span>
          </div>
          <p className="text-muted leading-relaxed">{claim.evaluationNotes}</p>
        </div>
      )}

      {/* Claimant Submit Action */}
      {isClaimant && !isFinal && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
          {claim.locked ? (
            <p className="text-xs font-medium text-error-text">
              Maximum 3 verification attempts reached. Awaiting final decision from the reporter.
            </p>
          ) : (
            <>
              <p className="text-xs text-muted">
                Remaining attempts:{' '}
                <strong className="font-mono tabular-nums text-ink">
                  {claim.maxAttempts - claim.attemptCount}
                </strong>
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => onSubmitAnswers(claim)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-50 text-ink text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                Submit Verification Answers
              </button>
            </>
          )}
        </div>
      )}

      {/* Finder Human Review Decision Controls */}
      {isFinder && !isFinal && claim.answers.length < 3 && (
        <div className="pt-3 border-t border-border">
          <p className="text-xs text-muted">
            Waiting for the claimant to submit answers to all 3 verification questions. Approve and
            reject controls will appear once their answers arrive.
          </p>
        </div>
      )}

      {isFinder && !isFinal && claim.answers.length === 3 && (
        <div className="pt-4 border-t border-border space-y-3">
          <label
            htmlFor={`review-note-${claim.id}`}
            className="block text-xs font-semibold text-ink"
          >
            Reporter Review Notes (Optional)
          </label>
          <input
            id={`review-note-${claim.id}`}
            type="text"
            maxLength={LIMITS.REVIEWER_NOTES_MAX}
            value={reviewNote}
            onChange={(e) => onReviewNoteChange(claim.id, e.target.value)}
            placeholder="Explain why the claimant answers matched or did not match your item..."
            className="findora-input w-full px-3.5 py-2 text-sm"
          />
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => onDecision(claim, 'approved')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-50 text-ink text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              Approve Ownership (Human Confirmation)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onDecision(claim, 'rejected')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-error/60 bg-surface hover:bg-error-bg disabled:opacity-50 text-error-text text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <XCircle className="w-4 h-4" aria-hidden="true" />
              Reject Claim
            </button>
          </div>
        </div>
      )}

      {claim.status === 'approved' && (
        <div className="pt-3 border-t border-border flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-ink">
            Ownership verified by human review. Schedule a safe Recovery Hub handover next.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('recovery')}
            className="px-4 py-2 rounded-xl bg-sidebar hover:bg-sidebar-hover text-white text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
          >
            Coordinate Recovery Hub Handover &rarr;
          </button>
        </div>
      )}

      {/* Audit History */}
      <details className="pt-2 border-t border-border/80 text-xs text-muted">
        <summary className="cursor-pointer font-medium text-ink">
          Audit Trail ({claim.history.length} event{claim.history.length === 1 ? '' : 's'})
        </summary>
        <ul className="mt-2 space-y-1.5 pl-2">
          {claim.history.map((h, i) => (
            <li key={i} className="font-mono text-[11px] tabular-nums">
              {new Date(h.at).toLocaleString()} · {h.action} — {h.note}
            </li>
          ))}
        </ul>
      </details>
    </article>
  );
};
