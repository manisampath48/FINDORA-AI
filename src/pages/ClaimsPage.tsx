import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchPrivateItemDetails,
  fetchUserClaims,
  reviewClaimDecision,
  submitClaimAnswers,
} from '../lib/dataService';
import { toUserSafeMessage } from '../lib/errors';
import { claimAnswersSchema } from '../lib/validation';
import type { ClaimRecord, PrivateItemDetails } from '../types/findora';
import { EmptyState } from '../components/Skeletons';
import { ClaimCard } from '../components/claims/ClaimCard';
import type { AppRoute } from '../components/AppShell';

interface ClaimsPageProps {
  onNavigate: (page: AppRoute) => void;
}

/**
 * Ownership verification and blind claim review workspace for claimants and finders.
 */
export const ClaimsPage: React.FC<ClaimsPageProps> = ({ onNavigate }) => {
  const { user } = useAuth();
  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [finderClues, setFinderClues] = useState<Record<string, PrivateItemDetails | null>>({});
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, [string, string, string]>>({});
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadClaims = useCallback(async () => {
    if (!user?.uid) return;
    setLoading(true);
    setError(null);
    try {
      const list = await fetchUserClaims(user.uid);
      setClaims(list);

      const finderClaims = list.filter((c) => c.finderId === user.uid);
      const cluePairs = await Promise.all(
        finderClaims.map(
          async (c) => [c.foundItemId, await fetchPrivateItemDetails(c.foundItemId)] as const
        )
      );
      const clueRecord: Record<string, PrivateItemDetails | null> = {};
      for (const [id, detail] of cluePairs) {
        clueRecord[id] = detail;
      }
      setFinderClues(clueRecord);
    } catch (err) {
      setError(toUserSafeMessage(err, 'Unable to load verification claims.'));
    } finally {
      setLoading(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    void loadClaims();
  }, [loadClaims]);

  const getDraft = (claim: ClaimRecord): [string, string, string] => {
    const existing = answerDrafts[claim.id];
    if (existing) return existing;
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
      setError(toUserSafeMessage(err, 'Could not submit verification answers.'));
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
      setError(toUserSafeMessage(err, 'Unable to save review decision.'));
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-36 findora-card animate-pulse" />
        <div className="h-36 findora-card animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-ink">
            Ownership Verification &amp; Review
          </h2>
          <p className="text-xs text-muted mt-0.5">
            3 non-revealing questions · Maximum 3 attempts · Human reporter always makes the final
            approval decision.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadClaims()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border bg-surface hover:bg-canvas text-xs font-semibold text-ink transition-colors shadow-xs whitespace-nowrap"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Refresh Claims
        </button>
      </div>

      {error && (
        <div
          id="claims-error-alert"
          role="alert"
          className="p-3.5 rounded-xl bg-error-bg border border-error/40 text-error-text text-sm flex items-start gap-2"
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
          {claims.map((claim) => (
            <ClaimCard
              key={claim.id}
              claim={claim}
              currentUid={user?.uid}
              draft={getDraft(claim)}
              privateClue={
                user?.uid === claim.finderId ? (finderClues[claim.foundItemId] ?? null) : null
              }
              reviewNote={reviewNotes[claim.id] || ''}
              busy={busyId === claim.id}
              hasError={Boolean(error)}
              onDraftChange={(claimId, next) =>
                setAnswerDrafts((prev) => ({ ...prev, [claimId]: next }))
              }
              onReviewNoteChange={(claimId, value) =>
                setReviewNotes((prev) => ({ ...prev, [claimId]: value }))
              }
              onSubmitAnswers={(c) => void handleSubmitAnswers(c)}
              onDecision={(c, decision) => void handleDecision(c, decision)}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      )}
    </div>
  );
};
