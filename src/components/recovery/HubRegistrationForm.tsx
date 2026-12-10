import React from 'react';
import { Loader2 } from 'lucide-react';
import { LocationPicker, type SelectedLocation } from '../LocationPicker';

export interface HubRegistrationFormProps {
  hubName: string;
  hubHours: string;
  hubInstructions: string;
  hubLocation: SelectedLocation;
  submitting: boolean;
  onNameChange: (value: string) => void;
  onHoursChange: (value: string) => void;
  onInstructionsChange: (value: string) => void;
  onLocationChange: (value: SelectedLocation) => void;
  onSubmit: (e: React.FormEvent) => void;
}

/**
 * Hub Staff form for registering a new active physical Recovery Hub location.
 */
export const HubRegistrationForm: React.FC<HubRegistrationFormProps> = ({
  hubName,
  hubHours,
  hubInstructions,
  hubLocation,
  submitting,
  onNameChange,
  onHoursChange,
  onInstructionsChange,
  onLocationChange,
  onSubmit,
}) => (
  <form onSubmit={onSubmit} className="findora-card p-6 space-y-4">
    <h3 className="text-base font-semibold text-ink">Register New Recovery Hub</h3>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div>
        <label htmlFor="hub-name" className="block text-xs font-medium text-ink mb-1">
          Hub Name *
        </label>
        <input
          id="hub-name"
          type="text"
          required
          value={hubName}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder="e.g., Central Transit Concourse Hub"
          className="findora-input w-full px-3 py-2 text-sm"
        />
      </div>
      <div>
        <label htmlFor="hub-hours" className="block text-xs font-medium text-ink mb-1">
          Operating Hours *
        </label>
        <input
          id="hub-hours"
          type="text"
          required
          value={hubHours}
          onChange={(e) => onHoursChange(e.target.value)}
          className="findora-input w-full px-3 py-2 text-sm"
        />
      </div>
    </div>

    <div>
      <label htmlFor="hub-instructions" className="block text-xs font-medium text-ink mb-1">
        Handover &amp; Contact Instructions *
      </label>
      <input
        id="hub-instructions"
        type="text"
        required
        value={hubInstructions}
        onChange={(e) => onInstructionsChange(e.target.value)}
        className="findora-input w-full px-3 py-2 text-sm"
      />
    </div>

    <LocationPicker value={hubLocation} onChange={onLocationChange} label="Hub Location *" />

    <div className="flex justify-end">
      <button
        type="submit"
        disabled={submitting}
        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sidebar hover:bg-sidebar-hover text-white text-xs font-semibold transition-colors shadow-xs"
      >
        {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
        Save Recovery Hub
      </button>
    </div>
  </form>
);
