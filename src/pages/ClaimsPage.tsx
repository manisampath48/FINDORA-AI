import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchPrivateItemDetails,
  fetchUserClaims,
  reviewClaimDecision,
  submitClaimAnswers,
} from '../lib/dataService';
import { claimAnswersSchema, LIMITS } from '../lib/validation';
import { EmptyState, PageSkeleton } from '../components/Skeletons';
import type { AppRoute } from '../components/AppShell';
import type { ClaimRecord, PrivateItemDetails } from '../types/findora';

interface ClaimsPageProps {
  onNavigate: (route: AppRoute) => void;
}

export const ClaimsPage: React.FC<ClaimsPageProps> = ({ onNavigate }) => {
  const { user } = useAuth();
  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Per-claim form states
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, [string, string, string]>>({});
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [finderClues, setFinderClues] = useState<Record<string, PrivateItemDetails | null>>({});

  const loadClaims = useCallback(async () => {
    if (!user?.uid) return;
    setLoading(true);
    setError(null);
    try {
      const list = await fetchUserClaims(user.uid);
      setClaims(list);

      // Load private hidden details strictly for claims where current user is the original found-item reporter
      const finderClaims = list.filter((c) => c.finderId === user.uid);
      const cluePairs = await Promise.all(
        finderClaims.map(async (c) => [c.foundItemId, await fetchPrivateItemDetails(c.foundItemId)] as const)
      );
      const clueRecord: Record<string, PrivateItemDetails | null> = {};
      for (const [id, detail] of cluePairs) {
        clueRecord[id] = detail;
      }
      setFinderClues(clueRecord);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load verification claims.');
    } finally {
      setLoading(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    void loadClaims();
  }, [loadClaims]);

  const getDraft = (claim: ClaimRecord): [string, string, string] => {
    if (answerDrafts[claim.id]) return answerDrafts[claim.id];
    return [claim.answers[0] || '', claim.answers[1] || '', claim.answers[2] || ''];
  };

  const handleSubmitAnswers = async (claim: ClaimRecord) => {
    if (!user) return;
    setError(null);
    const answers = getDraft(claim);
    const parsed = claimAnswersSchema.safeParse({ answers });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Please answer all 3 verification questions.');
      return;
    }

    setBusyId(claim.id);
    try {
      const updated = await submitClaimAnswers({
        claim,
        claimantId: user.uid,
        answers: parsed.data.answers,
      });
      setClaims((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit verification answers.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDecision = async (claim: ClaimRecord, decision: 'approved' | 'rejected') => {
    if (!user) return;
    setError(null);
    setBusyId(claim.id);
    try {
      const updated = await reviewClaimDecision({
        claim,
        reviewerId: user.uid,
        decision,
        reviewerNotes: reviewNotes[claim.id] || '',
      });
      setClaims((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save review decision.');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <PageSkeleton />;

  return (
    <div className="space-y-6">
      <div className="bg-gradient-to-r from-surface via-surface to-surface-cool/70 border border-border rounded-2xl shadow-card p-6">
        <h2 className="text-lg font-bold tracking-tight text-ink">Ownership Verification &amp; Claims</h2>
        <p className="text-sm text-muted mt-1 leading-relaxed">
          Claimants answer 3 leak-checked open-ended questions (maximum 3 attempts before automatic
          lock). The original found-item reporter always makes the final human approval or rejection
          decision.
        </p>
      </div>

      {error && (
        <div
          id="claims-error-alert"
          role="alert"
          aria-live="assertive"
          className="bg-error-bg border border-error/50 rounded-2xl p-4 text-sm text-error-text flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {claims.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="w-6 h-6" aria-hidden="true" />}
          title="No ownership claims yet"
          description="When you initiate a claim from Potential Matches — or when someone claims an item you reported found — verification questions and review controls appear here."
          actionLabel="Inspect Potential Matches"
          onAction={() => onNavigate('matches')}
        />
      ) : (
        <div className="space-y-6">
          {claims.map((claim) => {
            const isClaimant = user?.uid === claim.claimantId;
            const isFinder = user?.uid === claim.finderId;
            const isFinal = claim.status === 'approved' || claim.status === 'rejected';
            const draft = getDraft(claim);
            const privateClue = isFinder ? finderClues[claim.foundItemId] : null;

            return (
              <article
                key={claim.id}
                className="findora-card p-6 space-y-5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
                  <div className="space-y-1">
                    <p className="text-xs text-muted">
                      {isClaimant ? 'Role: Claimant (Lost Owner)' : 'Role: Original Reporter (Finder Reviewer)'}{' '}
                      · Attempts:{' '}
                      <span className="font-mono tabular-nums font-semibold text-ink">
                        {claim.attemptCount}/{claim.maxAttempts}
                      </span>
                    </p>
                    <h3 className="text-base font-bold text-ink">{claim.itemTitle}</h3>
                  </div>

                  <div className="flex items-center gap-2">
                    {claim.status === 'approved' && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-surface-teal border border-teal/35 text-teal-ink text-xs font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Approved by Reporter
                      </span>
                    )}
                    {claim.status === 'rejected' && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-error-bg border border-error/40 text-error-text text-xs font-semibold">
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        Rejected by Reporter
                      </span>
                    )}
                    {claim.status === 'locked' && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-warning-bg border border-warning-border text-warning-ink text-xs font-semibold">
                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        Locked (3/3 Attempts)
                      </span>
                    )}
                    {(claim.status === 'questions_ready' || claim.status === 'submitted') && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-surface-cool border border-border-cool text-blue-ink text-xs font-semibold">
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                        {claim.status === 'questions_ready' ? 'Awaiting Claimant Answers' : 'Pending Finder Review'}
                      </span>
                    )}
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
                    <div
                      key={q.id}
                      className="border border-border rounded-xl p-4 bg-canvas/65 space-y-2"
                    >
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
                            value={draft[idx]}
                            onChange={(e) => {
                              const next: [string, string, string] = [...draft] as [
                                string,
                                string,
                                string,
                              ];
                              next[idx] = e.target.value;
                              setAnswerDrafts((prev) => ({ ...prev, [claim.id]: next }));
                            }}
                            placeholder="Enter specific details only the owner would know..."
                            aria-invalid={Boolean(error)}
                            aria-describedby={error ? 'claims-error-alert' : undefined}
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
                        Maximum 3 verification attempts reached. Awaiting final decision from the
                        reporter.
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
                          disabled={busyId === claim.id}
                          onClick={() => void handleSubmitAnswers(claim)}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-50 text-ink text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
                        >
                          {busyId === claim.id && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          )}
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
                      Waiting for the claimant to submit answers to all 3 verification questions.
                      Approve and reject controls will appear once their answers arrive.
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
                      value={reviewNotes[claim.id] || ''}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({ ...prev, [claim.id]: e.target.value }))
                      }
                      placeholder="Explain why the claimant answers matched or did not match your item..."
                      className="findora-input w-full px-3.5 py-2 text-sm"
                    />
                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        disabled={busyId === claim.id}
                        onClick={() => void handleDecision(claim, 'approved')}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-50 text-ink text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                        Approve Ownership (Human Confirmation)
                      </button>
                      <button
                        type="button"
                        disabled={busyId === claim.id}
                        onClick={() => void handleDecision(claim, 'rejected')}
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
          })}
        </div>
      )}
    </div>
  );
};
