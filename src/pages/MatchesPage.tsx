import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Loader2,
  SearchCheck,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { fetchUserMatches, runMatchInvestigation, startOwnershipClaim } from '../lib/dataService';
import { toUserSafeMessage } from '../lib/errors';
import { DEFAULT_MATCH_WEIGHTS } from '../lib/matching';
import { EvidencePanel } from '../components/EvidencePanel';
import { EmptyState, PageSkeleton } from '../components/Skeletons';
import type { AppRoute } from '../components/AppShell';
import type { MatchRecord, MatchWeights } from '../types/findora';

interface MatchesPageProps {
  onNavigate: (route: AppRoute) => void;
}

export const MatchesPage: React.FC<MatchesPageProps> = ({ onNavigate }) => {
  const { user, profile } = useAuth();
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [showWeights, setShowWeights] = useState(false);
  const [weights, setWeights] = useState<MatchWeights>(DEFAULT_MATCH_WEIGHTS);

  const loadMatches = useCallback(async () => {
    if (!user?.uid) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchUserMatches(user.uid);
      setMatches(data);
    } catch (err) {
      setError(toUserSafeMessage(err, 'Unable to load candidate matches.'));
    } finally {
      setLoading(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  const computeWeightedPreview = (m: MatchRecord): { score: number; normalized: MatchWeights } => {
    const sum = weights.similarity + weights.reasoning + weights.distance + weights.time;
    const norm: MatchWeights =
      sum > 0
        ? {
            similarity: weights.similarity / sum,
            reasoning: weights.reasoning / sum,
            distance: weights.distance / sum,
            time: weights.time / sum,
          }
        : DEFAULT_MATCH_WEIGHTS;
    const score = Math.round(
      m.breakdown.similarity * norm.similarity +
        m.breakdown.reasoning * norm.reasoning +
        m.breakdown.distance * norm.distance +
        m.breakdown.time * norm.time
    );
    return { score, normalized: norm };
  };

  const handleInvestigate = async (match: MatchRecord) => {
    setBusyId(match.id);
    setActionMsg(null);
    setError(null);
    try {
      const updated = await runMatchInvestigation(match);
      setMatches((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setActionMsg(
        `Investigation Agent completed for "${match.lostItemTitle}": recommendation is ${
          updated.investigation?.recommendation === 'proceed_to_verification'
            ? 'Proceed to Verification'
            : 'Human Review'
        }.`
      );
    } catch (err) {
      setError(toUserSafeMessage(err, 'Investigation Agent failed.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleStartClaim = async (match: MatchRecord) => {
    if (!user) return;
    setBusyId(match.id);
    setError(null);
    try {
      await startOwnershipClaim({
        match,
        claimantId: user.uid,
        claimantName: profile?.name || user.displayName || 'Verified User',
      });
      setMatches((prev) =>
        prev.map((m) => (m.id === match.id ? { ...m, status: 'claim_submitted' } : m))
      );
      onNavigate('claims');
    } catch (err) {
      setError(toUserSafeMessage(err, 'Could not initiate ownership claim.'));
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <PageSkeleton />;

  return (
    <div className="space-y-6">
      <div className="bg-gradient-to-r from-surface via-surface to-surface-cool/70 border border-border rounded-2xl shadow-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-ink">
            Candidate Matches &amp; Evidence
          </h2>
          <p className="text-sm text-muted mt-1 leading-relaxed">
            Every match shows grounded supporting, conflicting, and missing signals. Run the
            Investigation Agent before initiating blind ownership verification.
          </p>
        </div>

        <button
          type="button"
          aria-expanded={showWeights}
          onClick={() => setShowWeights((s) => !s)}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-surface border border-border-strong hover:border-teal/70 text-xs font-semibold text-ink transition-colors shadow-xs whitespace-nowrap self-start"
        >
          <SlidersHorizontal className="w-4 h-4 text-teal-ink" aria-hidden="true" />
          {showWeights ? 'Hide Scoring Weights' : 'Configure Scoring Weights'}
        </button>
      </div>

      {/* Configurable Weights Panel */}
      {showWeights && (
        <section
          aria-label="Configurable match score weights"
          className="findora-section-cool p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-ink">
              Explainable Score Weights (Live Re-ranking)
            </h3>
            <button
              type="button"
              onClick={() => setWeights(DEFAULT_MATCH_WEIGHTS)}
              className="text-xs font-semibold text-blue-ink hover:text-ink underline"
            >
              Reset defaults
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {(
              [
                ['similarity', 'Attribute Similarity'],
                ['reasoning', 'Gemini Reasoning'],
                ['distance', 'Location Proximity'],
                ['time', 'Time Window'],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="bg-surface border border-border rounded-xl p-3 space-y-1.5">
                <div className="flex justify-between text-xs">
                  <label htmlFor={`weight-${key}`} className="font-medium text-ink">
                    {label}
                  </label>
                  <span className="font-mono tabular-nums text-muted">
                    {Math.round(weights[key] * 100)}%
                  </span>
                </div>
                <input
                  id={`weight-${key}`}
                  type="range"
                  min={0.05}
                  max={0.7}
                  step={0.05}
                  value={weights[key]}
                  onChange={(e) =>
                    setWeights((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                  }
                  className="w-full accent-teal"
                />
              </div>
            ))}
          </div>
        </section>
      )}

      {error && (
        <div
          role="alert"
          aria-live="assertive"
          className="bg-error-bg border border-error/50 rounded-2xl p-4 text-sm text-error-text flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {actionMsg && (
        <div
          role="status"
          aria-live="polite"
          className="findora-surface-teal p-4 text-sm text-ink flex items-center gap-2.5"
        >
          <CheckCircle2 className="w-4 h-4 text-teal-ink shrink-0" aria-hidden="true" />
          <span>{actionMsg}</span>
        </div>
      )}

      {matches.length === 0 ? (
        <EmptyState
          icon={<SearchCheck className="w-6 h-6" aria-hidden="true" />}
          title="No candidate matches yet"
          description="Matches appear automatically when a Lost report and a Found report from different users share category, area, timeline, and extracted attributes."
          actionLabel="View My Reports"
          onAction={() => onNavigate('my-reports')}
        />
      ) : (
        <div className="space-y-6">
          {[...matches]
            .sort((a, b) => computeWeightedPreview(b).score - computeWeightedPreview(a).score)
            .map((match) => {
              const preview = computeWeightedPreview(match);
              const isLostOwner = user?.uid === match.lostReporterId;
              const canClaim =
                isLostOwner &&
                match.status !== 'claim_submitted' &&
                match.status !== 'resolved' &&
                match.status !== 'dismissed';

              return (
                <article key={match.id} className="findora-card p-6 space-y-5">
                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-border pb-4">
                    <div className="space-y-1">
                      <p className="text-xs text-muted">
                        {isLostOwner
                          ? 'Your Lost Report ↔ Found Listing'
                          : 'Lost Listing ↔ Your Found Report'}{' '}
                        · Status:{' '}
                        <strong className="text-ink">{match.status.replace('_', ' ')}</strong>
                      </p>
                      <h3 className="text-base sm:text-lg font-bold text-ink">
                        {match.lostItemTitle}{' '}
                        <span className="font-normal text-muted">matched with</span>{' '}
                        {match.foundItemTitle}
                      </h3>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="px-4 py-2 rounded-xl bg-surface-teal border border-teal/35 text-ink text-center">
                        <p className="text-[11px] font-semibold text-teal-ink leading-none">
                          Match Score
                        </p>
                        <p className="text-lg font-bold font-mono tabular-nums leading-tight mt-0.5">
                          {preview.score}%
                        </p>
                      </div>
                    </div>
                  </div>

                  <EvidencePanel
                    score={preview.score}
                    breakdown={match.breakdown}
                    weights={preview.normalized}
                    evidence={match.evidence}
                  />

                  {/* Investigation Agent Output */}
                  {match.investigation && (
                    <div className="border border-border-cool rounded-xl p-5 bg-surface-cool/50 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                          <span className="w-7 h-7 rounded-lg bg-surface border border-border-cool text-teal-ink flex items-center justify-center shrink-0">
                            <Bot className="w-4 h-4" aria-hidden="true" />
                          </span>
                          <span>Investigation Agent Assessment</span>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold ${
                            match.investigation.recommendation === 'proceed_to_verification'
                              ? 'bg-surface-teal border border-teal/35 text-teal-ink'
                              : 'bg-warning-bg border border-warning-border text-warning-ink'
                          }`}
                        >
                          {match.investigation.recommendation === 'proceed_to_verification' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          ) : (
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          )}
                          <span>
                            Recommendation:{' '}
                            {match.investigation.recommendation === 'proceed_to_verification'
                              ? 'Proceed to Verification'
                              : 'Human Review Required'}
                          </span>
                        </span>
                      </div>
                      <p className="text-sm text-ink leading-relaxed">
                        {match.investigation.rationale}
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-1">
                        <div className="bg-surface border border-border rounded-xl p-3.5">
                          <p className="font-semibold text-ink mb-1.5">Matching Traits</p>
                          <ul className="space-y-1 text-ink">
                            {match.investigation.matchingTraits.length > 0 ? (
                              match.investigation.matchingTraits.map((t, i) => (
                                <li key={i}>• {t}</li>
                              ))
                            ) : (
                              <li className="text-muted">None enumerated</li>
                            )}
                          </ul>
                        </div>
                        <div className="bg-surface border border-border rounded-xl p-3.5">
                          <p className="font-semibold text-error-text mb-1.5">Conflicting Traits</p>
                          <ul className="space-y-1 text-error-text">
                            {match.investigation.conflictingTraits.length > 0 ? (
                              match.investigation.conflictingTraits.map((t, i) => (
                                <li key={i}>• {t}</li>
                              ))
                            ) : (
                              <li className="text-muted">No direct conflicts flagged</li>
                            )}
                          </ul>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
                    <button
                      type="button"
                      disabled={
                        busyId === match.id ||
                        match.status === 'resolved' ||
                        match.status === 'dismissed'
                      }
                      onClick={() => void handleInvestigate(match)}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sidebar hover:bg-sidebar-hover disabled:opacity-50 text-white text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
                    >
                      {busyId === match.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Bot className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {match.investigation
                        ? 'Re-run Investigation Agent'
                        : 'Run Investigation Agent'}
                    </button>

                    {canClaim ? (
                      <button
                        type="button"
                        disabled={busyId === match.id}
                        onClick={() => void handleStartClaim(match)}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-50 text-ink text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
                      >
                        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                        Start Ownership Verification Claim
                      </button>
                    ) : match.status === 'claim_submitted' ? (
                      <button
                        type="button"
                        onClick={() => onNavigate('claims')}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal hover:bg-teal-hover text-ink text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
                      >
                        Open Verification Claim &rarr;
                      </button>
                    ) : match.status === 'resolved' ? (
                      <span className="text-xs font-medium text-teal-ink">
                        This match has been resolved.
                      </span>
                    ) : match.status === 'dismissed' ? (
                      <span className="text-xs text-muted">This match was dismissed.</span>
                    ) : (
                      <span className="text-xs text-muted">
                        Only the lost-item reporter can initiate an ownership claim.
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
        </div>
      )}
    </div>
  );
};
