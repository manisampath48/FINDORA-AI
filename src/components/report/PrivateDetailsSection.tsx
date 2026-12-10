import React from 'react';
import { Lock } from 'lucide-react';
import { LIMITS } from '../../lib/validation';

export interface PrivateDetailsSectionProps {
  isLost: boolean;
  hiddenDetail: string;
  privateNotes: string;
  onHiddenDetailChange: (value: string) => void;
  onPrivateNotesChange: (value: string) => void;
}

/**
 * Protected private identifying detail and custody notes section for lost/found reports.
 */
export const PrivateDetailsSection: React.FC<PrivateDetailsSectionProps> = ({
  isLost,
  hiddenDetail,
  privateNotes,
  onHiddenDetailChange,
  onPrivateNotesChange,
}) => (
  <div className="rounded-xl bg-surface-cool/55 border border-border-cool p-5 space-y-4">
    <div className="flex items-start gap-3">
      <span className="w-8 h-8 rounded-lg bg-surface border border-border-cool text-blue-ink flex items-center justify-center shrink-0 mt-0.5">
        <Lock className="w-4 h-4" aria-hidden="true" />
      </span>
      <div>
        <h3 className="text-sm font-semibold text-ink">
          {isLost
            ? 'Private Identifying Details (Protected)'
            : 'Private Hidden Detail & Custody Notes (Hidden from Public Listings)'}
        </h3>
        <p className="text-xs text-muted mt-0.5">
          Saved in a restricted subcollection readable only by you and authorized Recovery Hub
          staff. Never shown in public search listings.
        </p>
      </div>
    </div>

    <div>
      <label htmlFor="hidden-detail" className="block text-xs font-medium text-ink mb-1">
        {isLost
          ? 'Private identifying detail (e.g., engraving, contents, lockscreen clue)'
          : 'Hidden detail kept secret for blind ownership verification'}
      </label>
      <textarea
        id="hidden-detail"
        rows={2}
        maxLength={LIMITS.HIDDEN_DETAIL_MAX}
        value={hiddenDetail}
        onChange={(e) => onHiddenDetailChange(e.target.value)}
        placeholder={
          isLost
            ? 'Optional detail only you would know about the item...'
            : 'Optional detail not mentioned above (e.g., initials inside lining, specific sticker, card name)...'
        }
        className="findora-input w-full px-3.5 py-2 text-sm"
      />
    </div>

    <div>
      <label htmlFor="private-notes" className="block text-xs font-medium text-ink mb-1">
        Additional Private Notes (Optional)
      </label>
      <input
        id="private-notes"
        type="text"
        maxLength={LIMITS.PRIVATE_NOTES_MAX}
        value={privateNotes}
        onChange={(e) => onPrivateNotesChange(e.target.value)}
        placeholder="e.g., Currently stored safely at desk until hub drop-off"
        className="findora-input w-full px-3.5 py-2 text-sm"
      />
    </div>
  </div>
);
