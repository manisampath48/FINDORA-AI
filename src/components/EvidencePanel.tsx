import React from 'react';
import { AlertCircle, CheckCircle2, HelpCircle, MapPin, Clock, ShieldAlert } from 'lucide-react';
import type { MatchBreakdown, MatchEvidence, MatchWeights } from '../types/findora';

interface EvidencePanelProps {
  score: number;
  breakdown: MatchBreakdown;
  weights: MatchWeights;
  evidence: MatchEvidence;
}

export const EvidencePanel: React.FC<EvidencePanelProps> = ({
  score,
  breakdown,
  weights,
  evidence,
}) => {
  return (
    <div className="space-y-5">
      {/* Grounded explanation & legal/security disclaimer */}
      <div className="bg-surface-cool/60 border border-border-cool rounded-xl p-4 space-y-2">
        <p className="text-sm font-medium text-ink leading-relaxed">{evidence.explanation}</p>
        <div className="flex items-start gap-2 text-xs text-muted">
          <ShieldAlert className="w-4 h-4 text-blue-ink shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            AI score ({score}/100) indicates candidate compatibility only — it is never proof of
            ownership. Final ownership requires verification answers and reporter confirmation.
          </span>
        </div>
      </div>

      {/* Weighted Breakdown Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          {
            label: 'Attribute Similarity',
            value: breakdown.similarity,
            weight: weights.similarity,
          },
          { label: 'Gemini Reasoning', value: breakdown.reasoning, weight: weights.reasoning },
          { label: 'Location Proximity', value: breakdown.distance, weight: weights.distance },
          { label: 'Time Compatibility', value: breakdown.time, weight: weights.time },
        ].map((metric) => (
          <div key={metric.label} className="border border-border rounded-xl p-3.5 bg-canvas/55">
            <p className="text-xs font-medium text-muted">{metric.label}</p>
            <div className="flex items-baseline justify-between mt-1.5">
              <span className="text-lg font-bold text-ink tabular-nums">
                {metric.value}
                <span className="text-xs font-normal text-muted">/100</span>
              </span>
              <span className="text-xs font-mono text-muted tabular-nums">
                {Math.round(metric.weight * 100)}% wt
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Location & Date Compatibility */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-border bg-surface">
          <span className="w-7 h-7 rounded-lg bg-surface-cool text-blue-ink flex items-center justify-center shrink-0">
            <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <div>
            <p className="font-semibold text-ink">Location Compatibility</p>
            <p className="text-muted mt-0.5">{evidence.locationCompatibility}</p>
          </div>
        </div>
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-border bg-surface">
          <span className="w-7 h-7 rounded-lg bg-surface-teal text-teal-ink flex items-center justify-center shrink-0">
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <div>
            <p className="font-semibold text-ink">Timeline Compatibility</p>
            <p className="text-muted mt-0.5">{evidence.timeCompatibility}</p>
          </div>
        </div>
      </div>

      {/* Supporting / Conflicting / Missing Lists */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="border border-border rounded-xl p-4 bg-surface">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink mb-2.5">
            <CheckCircle2 className="w-4 h-4 text-teal-ink shrink-0" aria-hidden="true" />
            <span>Supporting ({evidence.supporting.length})</span>
          </div>
          {evidence.supporting.length === 0 ? (
            <p className="text-xs text-muted">No supporting field matches recorded.</p>
          ) : (
            <ul className="space-y-2 text-xs text-ink">
              {evidence.supporting.map((item, idx) => (
                <li key={idx} className="leading-relaxed">
                  {item}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border border-border rounded-xl p-4 bg-surface">
          <div className="flex items-center gap-2 text-sm font-semibold text-error-text mb-2.5">
            <AlertCircle className="w-4 h-4 text-error-text shrink-0" aria-hidden="true" />
            <span>Conflicting ({evidence.conflicting.length})</span>
          </div>
          {evidence.conflicting.length === 0 ? (
            <p className="text-xs text-muted">No conflicting fields detected.</p>
          ) : (
            <ul className="space-y-2 text-xs text-error-text">
              {evidence.conflicting.map((item, idx) => (
                <li key={idx} className="leading-relaxed">
                  {item}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border border-border rounded-xl p-4 bg-surface">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink mb-2.5">
            <HelpCircle className="w-4 h-4 text-warning-ink shrink-0" aria-hidden="true" />
            <span>Missing ({evidence.missing.length})</span>
          </div>
          {evidence.missing.length === 0 ? (
            <p className="text-xs text-muted">All primary comparison attributes present.</p>
          ) : (
            <ul className="space-y-2 text-xs text-muted">
              {evidence.missing.map((item, idx) => (
                <li key={idx} className="leading-relaxed">
                  {item}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Recommended Next Action */}
      <div className="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-warning-bg border border-warning-border text-xs text-warning-ink">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-warning-ink" aria-hidden="true" />
        <span>
          <strong className="font-semibold text-ink">Next Action:</strong> {evidence.nextAction}
        </span>
      </div>
    </div>
  );
};
