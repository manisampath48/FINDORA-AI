import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, ImageOff } from 'lucide-react';
import type { ItemRecord } from '../../types/findora';
import type { AppRoute } from '../AppShell';

export interface ReportSuccessViewProps {
  mode: 'lost' | 'found';
  item: ItemRecord;
  matchesCreated: number;
  mediaPreviewUrl?: string;
  aiNote?: string;
  onNavigate: (route: AppRoute) => void;
  onViewReportsByType?: (filter: 'all' | 'lost' | 'found') => void;
  onReset: () => void;
}

/**
 * Confirmation summary rendered after a lost or found report is saved to Firestore
 * and scanned for candidate matches.
 */
export const ReportSuccessView: React.FC<ReportSuccessViewProps> = ({
  mode,
  item,
  matchesCreated,
  mediaPreviewUrl,
  aiNote,
  onNavigate,
  onViewReportsByType,
  onReset,
}) => {
  const isLost = mode === 'lost';
  const [confirmationImageBroken, setConfirmationImageBroken] = useState(false);

  return (
    <div className="findora-card p-6 sm:p-8 max-w-2xl space-y-6">
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-xl bg-surface-teal text-teal-ink flex items-center justify-center shrink-0">
          <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-lg font-bold text-ink">
            {isLost ? 'Lost item report saved' : 'Found item report saved'}
          </h2>
          <p className="text-sm text-muted mt-1">
            {item.extractedAttributes.source === 'multimodal'
              ? 'Photograph compressed and saved in Firestore, then analyzed with multimodal Gemini extraction.'
              : 'Saved to Firestore with text-only Gemini attribute extraction.'}
          </p>
        </div>
      </div>

      <div className="bg-canvas/75 border border-border rounded-xl p-4 space-y-3 text-sm">
        <div className="flex flex-col sm:flex-row gap-4">
          {mediaPreviewUrl &&
            (confirmationImageBroken ? (
              <div className="w-24 h-24 rounded-xl border border-border-strong bg-surface flex flex-col items-center justify-center text-muted text-[11px] text-center p-2 shrink-0">
                <ImageOff className="w-5 h-5 mb-1" aria-hidden="true" />
                <span>Preview unavailable</span>
              </div>
            ) : (
              <img
                src={mediaPreviewUrl}
                alt={item.title}
                onError={() => setConfirmationImageBroken(true)}
                className="w-24 h-24 rounded-xl object-cover border border-border shrink-0 bg-surface"
              />
            ))}
          <div className="space-y-1.5 min-w-0">
            <p className="font-semibold text-ink">{item.title}</p>
            <p className="text-xs text-muted">{item.extractedAttributes.summary}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink pt-2 border-t border-border">
          <span>Brand: {item.extractedAttributes.brand}</span>
          <span>Colors: {item.extractedAttributes.colors.join(', ') || 'Unspecified'}</span>
          <span>Shape: {item.extractedAttributes.shape}</span>
          <span>
            Private clue:{' '}
            {item.hasPrivateClue ? 'Stored securely in private subcollection' : 'None'}
          </span>
        </div>
      </div>

      {aiNote ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-warning-border bg-warning-bg p-4 text-sm text-warning-ink flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-warning-ink" aria-hidden="true" />
          <p>{aiNote}</p>
        </div>
      ) : (
        <div className="rounded-xl border border-border-cool bg-surface-cool/55 p-4 text-sm text-ink">
          {matchesCreated > 0 ? (
            <p>
              FINDORA AI discovered{' '}
              <strong className="font-semibold tabular-nums">{matchesCreated}</strong> potential
              match
              {matchesCreated === 1 ? '' : 'es'} with grounded evidence.
            </p>
          ) : (
            <p className="text-muted">
              No matching {isLost ? 'found' : 'lost'} listings qualified yet. Future opposite-type
              reports will automatically be checked against this listing.
            </p>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => {
            if (onViewReportsByType) {
              onViewReportsByType(mode);
            } else {
              onNavigate('my-reports');
            }
          }}
          className="px-4 py-2.5 rounded-xl bg-teal hover:bg-teal-hover text-ink font-semibold text-sm transition-colors shadow-xs whitespace-nowrap"
        >
          {isLost ? 'View in Lost Items' : 'View in Found Items'}
        </button>
        {matchesCreated > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="px-4 py-2.5 rounded-xl bg-sidebar hover:bg-sidebar-hover text-white font-semibold text-sm transition-colors shadow-xs whitespace-nowrap"
          >
            Inspect Potential Matches
          </button>
        )}
        <button
          type="button"
          onClick={onReset}
          className="px-4 py-2.5 rounded-xl bg-surface border border-border-strong hover:border-ink/40 text-ink font-medium text-sm transition-colors whitespace-nowrap"
        >
          File Another Report
        </button>
      </div>
    </div>
  );
};
