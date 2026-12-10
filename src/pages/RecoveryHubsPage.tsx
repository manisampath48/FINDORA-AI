import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CalendarClock,
  CheckCircle2,
  Loader2,
  MapPin,
  PackageCheck,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  advanceRecoveryRecord,
  createRecoveryHub,
  fetchActiveHubs,
  fetchItemById,
  fetchRecoveryRecords,
  fetchUserClaims,
  scheduleRecoveryHandover,
} from '../lib/dataService';
import { findNearestHub } from '../lib/matching';
import { hubFormSchema } from '../lib/validation';
import { LocationPicker, type SelectedLocation } from '../components/LocationPicker';
import { HandoverCodePanel } from '../components/HandoverCodePanel';
import { EmptyState, PageSkeleton } from '../components/Skeletons';
import type { ClaimRecord, RecoveryHub, RecoveryRecord } from '../types/findora';

const SUGGESTED_SLOTS = [
  'Tomorrow · 10:00 AM – 11:30 AM',
  'Tomorrow · 2:00 PM – 4:00 PM',
  'Next Business Day · 9:00 AM – 11:00 AM',
  'Next Business Day · 4:00 PM – 6:00 PM',
];

export const RecoveryHubsPage: React.FC = () => {
  const { user, isHubStaff } = useAuth();
  const [hubs, setHubs] = useState<RecoveryHub[]>([]);
  const [records, setRecords] = useState<RecoveryRecord[]>([]);
  const [approvedClaims, setApprovedClaims] = useState<ClaimRecord[]>([]);
  const [claimCoords, setClaimCoords] = useState<Record<string, { lat: number; lng: number }>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Schedule handover state
  const [selectedHubByClaim, setSelectedHubByClaim] = useState<Record<string, string>>({});
  const [selectedSlotByClaim, setSelectedSlotByClaim] = useState<Record<string, string>>({});
  const [coordNoteByClaim, setCoordNoteByClaim] = useState<Record<string, string>>({});
  const [contactByClaim, setContactByClaim] = useState<Record<string, string>>({});

  // HubStaff create hub form
  const [showCreateHub, setShowCreateHub] = useState(false);
  const [hubName, setHubName] = useState('');
  const [hubHours, setHubHours] = useState('Mon–Sat 08:00–20:00');
  const [hubInstructions, setHubInstructions] = useState(
    'Present government photo ID and your FINDORA Claim ID at Desk A.'
  );
  const [hubLocation, setHubLocation] = useState<SelectedLocation>({
    locationArea: '',
    exactAddress: '',
    lat: 37.7749,
    lng: -122.4194,
  });

  const loadData = useCallback(async () => {
    if (!user?.uid) return;
    setLoading(true);
    setError(null);
    try {
      const [hubList, recList, claimList] = await Promise.all([
        fetchActiveHubs(),
        fetchRecoveryRecords(user.uid, isHubStaff),
        fetchUserClaims(user.uid),
      ]);
      setHubs(hubList);
      setRecords(recList);

      const scheduledClaimIds = new Set(recList.map((r) => r.claimId));
      const readyClaims = claimList.filter(
        (c) => c.status === 'approved' && !scheduledClaimIds.has(c.id)
      );
      setApprovedClaims(readyClaims);

      // Resolve approximate coordinates for approved claims to recommend nearest hub
      const coordsMap: Record<string, { lat: number; lng: number }> = {};
      await Promise.all(
        readyClaims.map(async (c) => {
          const item = await fetchItemById(c.foundItemId);
          if (item) {
            coordsMap[c.id] = { lat: item.approxLat, lng: item.approxLng };
          }
        })
      );
      setClaimCoords(coordsMap);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Recovery Hubs.');
    } finally {
      setLoading(false);
    }
  }, [user?.uid, isHubStaff]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateHub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.email) return;
    setError(null);

    const parsed = hubFormSchema.safeParse({
      name: hubName,
      address: hubLocation.exactAddress || hubLocation.locationArea,
      lat: hubLocation.lat,
      lng: hubLocation.lng,
      hours: hubHours,
      contactInstructions: hubInstructions,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Please complete all Recovery Hub fields.');
      return;
    }

    setBusyId('create-hub');
    try {
      const created = await createRecoveryHub({
        ...parsed.data,
        staffEmail: user.email,
      });
      setHubs((prev) => [created, ...prev]);
      setShowCreateHub(false);
      setHubName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register Recovery Hub.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSchedule = async (claim: ClaimRecord) => {
    if (!user) return;
    setError(null);

    const coords = claimCoords[claim.id];
    const nearest = coords ? findNearestHub(coords.lat, coords.lng, hubs) : null;
    const chosenHubId = selectedHubByClaim[claim.id] || nearest?.hub.id || hubs[0]?.id;
    const hub = hubs.find((h) => h.id === chosenHubId);
    if (!hub) {
      setError('No active Recovery Hub is registered yet. Hub staff must register a Recovery Hub first.');
      return;
    }

    const slot = selectedSlotByClaim[claim.id] || SUGGESTED_SLOTS[0];
    setBusyId(claim.id);
    try {
      const rec = await scheduleRecoveryHandover({
        claim,
        hub,
        handoverSlot: slot,
        coordinationNote: coordNoteByClaim[claim.id] || 'Scheduled via FINDORA AI.',
        contactShared: contactByClaim[claim.id] || user.email || '',
        actorId: user.uid,
        actorRole: isHubStaff ? 'hubStaff' : 'user',
      });
      setRecords((prev) => [rec, ...prev]);
      setApprovedClaims((prev) => prev.filter((c) => c.id !== claim.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not schedule handover.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAdvance = async (
    record: RecoveryRecord,
    action: 'confirm_receipt' | 'confirm_release' | 'confirm_recovered'
  ) => {
    if (!user) return;
    setError(null);
    setBusyId(record.id);
    try {
      const updated = await advanceRecoveryRecord({
        record,
        action,
        actorId: user.uid,
        actorRole: isHubStaff ? 'hubStaff' : 'user',
        note:
          action === 'confirm_receipt'
            ? 'Received and tagged at Recovery Hub desk.'
            : action === 'confirm_release'
              ? 'ID checked and item released to verified claimant.'
              : 'Owner confirmed safe receipt of recovered item.',
      });
      setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update recovery status.');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <PageSkeleton />;

  return (
    <div className="space-y-8">
      <div className="bg-gradient-to-r from-surface via-surface to-surface-cool/70 border border-border rounded-2xl shadow-card p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-ink">Recovery Hubs &amp; Safe Handovers</h2>
          <p className="text-sm text-muted mt-1 leading-relaxed">
            Coordinate verified item handovers at staffed Recovery Hubs. Items are marked{' '}
            <strong className="text-ink">recovered</strong> only after final owner
            confirmation.
          </p>
        </div>

        {isHubStaff && (
          <button
            type="button"
            onClick={() => setShowCreateHub((s) => !s)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal hover:bg-teal-hover text-ink text-xs font-semibold transition-colors shadow-xs whitespace-nowrap self-start"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            {showCreateHub ? 'Cancel New Hub' : 'Register Recovery Hub'}
          </button>
        )}
      </div>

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

      {/* HubStaff Hub Registration Form */}
      {isHubStaff && showCreateHub && (
        <form
          onSubmit={(e) => void handleCreateHub(e)}
          className="findora-card p-6 space-y-4"
        >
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
                onChange={(e) => setHubName(e.target.value)}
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
                onChange={(e) => setHubHours(e.target.value)}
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
              onChange={(e) => setHubInstructions(e.target.value)}
              className="findora-input w-full px-3 py-2 text-sm"
            />
          </div>

          <LocationPicker value={hubLocation} onChange={setHubLocation} label="Hub Location *" />

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busyId === 'create-hub'}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sidebar hover:bg-sidebar-hover text-white text-xs font-semibold transition-colors shadow-xs"
            >
              {busyId === 'create-hub' && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              Save Recovery Hub
            </button>
          </div>
        </form>
      )}

      {/* Approved Claims Ready for Handover Scheduling */}
      {approvedClaims.length > 0 && (
        <section className="space-y-4">
          <h3 className="text-base font-bold tracking-tight text-ink">
            Approved Claims Ready to Schedule
          </h3>
          {approvedClaims.map((claim) => {
            const coords = claimCoords[claim.id];
            const nearest = coords ? findNearestHub(coords.lat, coords.lng, hubs) : null;
            const currentHubId = selectedHubByClaim[claim.id] || nearest?.hub.id || hubs[0]?.id || '';

            return (
              <div
                key={claim.id}
                className="findora-card p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs text-muted">Ownership Approved · Ready for Hub Drop-off</p>
                    <h4 className="text-base font-bold text-ink">{claim.itemTitle}</h4>
                  </div>
                  {nearest && (
                    <span className="text-xs font-semibold text-teal-ink bg-surface-teal border border-teal/30 px-3 py-1 rounded-lg">
                      Nearest Hub: {nearest.hub.name} (~{nearest.distanceKm} km)
                    </span>
                  )}
                </div>

                {hubs.length === 0 ? (
                  <p className="text-xs text-error-text">
                    No active Recovery Hubs exist yet. Ask hub staff to register a Recovery Hub to
                    schedule this handover.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor={`hub-select-${claim.id}`}
                        className="block text-xs font-medium text-ink mb-1"
                      >
                        Select Recovery Hub
                      </label>
                      <select
                        id={`hub-select-${claim.id}`}
                        value={currentHubId}
                        onChange={(e) =>
                          setSelectedHubByClaim((prev) => ({ ...prev, [claim.id]: e.target.value }))
                        }
                        className="findora-input w-full px-3 py-2 text-sm"
                      >
                        {hubs.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name} — {h.address}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor={`slot-select-${claim.id}`}
                        className="block text-xs font-medium text-ink mb-1"
                      >
                        Suggested Handover Slot
                      </label>
                      <select
                        id={`slot-select-${claim.id}`}
                        value={selectedSlotByClaim[claim.id] || SUGGESTED_SLOTS[0]}
                        onChange={(e) =>
                          setSelectedSlotByClaim((prev) => ({ ...prev, [claim.id]: e.target.value }))
                        }
                        className="findora-input w-full px-3 py-2 text-sm"
                      >
                        {SUGGESTED_SLOTS.map((slot) => (
                          <option key={slot} value={slot}>
                            {slot}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor={`contact-input-${claim.id}`}
                        className="block text-xs font-medium text-ink mb-1"
                      >
                        Safe Contact Detail (Visible only to authorized handover participants)
                      </label>
                      <input
                        id={`contact-input-${claim.id}`}
                        type="text"
                        value={contactByClaim[claim.id] ?? user?.email ?? ''}
                        onChange={(e) =>
                          setContactByClaim((prev) => ({ ...prev, [claim.id]: e.target.value }))
                        }
                        className="findora-input w-full px-3 py-2 text-sm"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={`coord-note-${claim.id}`}
                        className="block text-xs font-medium text-ink mb-1"
                      >
                        Coordination Note
                      </label>
                      <input
                        id={`coord-note-${claim.id}`}
                        type="text"
                        value={coordNoteByClaim[claim.id] || ''}
                        onChange={(e) =>
                          setCoordNoteByClaim((prev) => ({ ...prev, [claim.id]: e.target.value }))
                        }
                        placeholder="e.g., Will drop item at desk 15 minutes before slot"
                        className="findora-input w-full px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                )}

                {hubs.length > 0 && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busyId === claim.id}
                      onClick={() => void handleSchedule(claim)}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal hover:bg-teal-hover text-ink text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
                    >
                      <CalendarClock className="w-4 h-4" aria-hidden="true" />
                      Confirm Handover Slot
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* Active & Completed Recovery Handover Records */}
      <section className="space-y-4">
        <h3 className="text-base font-bold tracking-tight text-ink">
          Handover &amp; Custody Records{' '}
          <span className="font-mono text-sm font-semibold text-muted tabular-nums">
            ({records.length})
          </span>
        </h3>
        {records.length === 0 ? (
          <EmptyState
            icon={<PackageCheck className="w-6 h-6" aria-hidden="true" />}
            title="No scheduled handovers yet"
            description="Once a reporter approves an ownership claim, you can coordinate a staffed Recovery Hub handover here."
            headingLevel="h4"
          />
        ) : (
          <div className="space-y-4">
            {records.map((rec) => {
              const isClaimant = user?.uid === rec.claimantId;
              return (
                <article
                  key={rec.id}
                  className="findora-card p-6 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border pb-3">
                    <div>
                      <p className="text-xs text-muted">
                        Hub: <strong className="text-ink">{rec.hubName}</strong> · Slot:{' '}
                        {rec.handoverSlot}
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

                  {/* Protected Coordination Instructions (Authorized participants & hubStaff only) */}
                  <div className="bg-surface-cool/55 border border-border-cool rounded-xl p-4 text-xs space-y-1">
                    <p className="font-semibold text-ink">
                      Authorized Coordination Details
                    </p>
                    <p className="text-ink">Hub Address: {rec.hubAddress}</p>
                    <p className="text-ink">Shared Contact: {rec.contactShared}</p>
                    <p className="text-muted">Notes: {rec.coordinationNote}</p>
                  </div>

                  {/* Secure One-Time Handover Code & QR Panel */}
                  {user && (
                    <HandoverCodePanel
                      record={rec}
                      currentUid={user.uid}
                      currentRole={isHubStaff ? 'hubStaff' : 'user'}
                      onRecovered={(updated) =>
                        setRecords((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
                      }
                    />
                  )}

                  {/* Role-Based Workflow Actions */}
                  <div className="flex flex-wrap items-center gap-3">
                    {isHubStaff && rec.status === 'scheduled' && (
                      <button
                        type="button"
                        disabled={busyId === rec.id}
                        onClick={() => void handleAdvance(rec, 'confirm_receipt')}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sidebar hover:bg-sidebar-hover text-white text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
                      >
                        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                        Hub Staff: Confirm Item Receipt
                      </button>
                    )}
                    {isHubStaff && rec.status === 'received_at_hub' && (
                      <button
                        type="button"
                        disabled={busyId === rec.id}
                        onClick={() => void handleAdvance(rec, 'confirm_release')}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sidebar hover:bg-sidebar-hover text-white text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
                      >
                        <PackageCheck className="w-4 h-4" aria-hidden="true" />
                        Hub Staff: Confirm Release to Owner
                      </button>
                    )}
                    {isClaimant && rec.status !== 'recovered' && rec.status !== 'cancelled' && (
                      <button
                        type="button"
                        disabled={busyId === rec.id}
                        onClick={() => void handleAdvance(rec, 'confirm_recovered')}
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
                          {new Date(entry.at).toLocaleString()} · [{entry.actorRole}] {entry.event}{' '}
                          — {entry.note}
                        </li>
                      ))}
                    </ul>
                  </details>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Hubs Directory (Tinted secondary section containing white cards) */}
      <section className="bg-surface-cool/70 border border-border-cool rounded-2xl shadow-card p-5 sm:p-6 space-y-4">
        <h3 className="text-base font-bold tracking-tight text-ink">
          Active Recovery Hubs{' '}
          <span className="font-mono text-sm font-semibold text-muted tabular-nums">
            ({hubs.length})
          </span>
        </h3>
        {hubs.length === 0 ? (
          <div className="bg-surface border border-border rounded-xl p-6 text-sm text-muted">
            No Recovery Hubs registered yet.{' '}
            {isHubStaff
              ? 'Use "Register Recovery Hub" above to add your first physical drop-off desk.'
              : 'Hub staff can register staffed Recovery Hubs here.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {hubs.map((hub) => (
              <div
                key={hub.id}
                className="bg-surface border border-border rounded-xl p-5 space-y-2 shadow-xs"
              >
                <div className="flex items-center gap-2.5 text-sm font-bold text-ink">
                  <span className="w-8 h-8 rounded-lg bg-surface-teal text-teal-ink flex items-center justify-center shrink-0">
                    <Building2 className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span>{hub.name}</span>
                </div>
                <p className="text-xs text-ink flex items-start gap-1.5 pt-1">
                  <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-muted" aria-hidden="true" />
                  <span>{hub.address}</span>
                </p>
                <p className="text-xs text-muted">Hours: {hub.hours}</p>
                <p className="text-xs text-muted">{hub.contactInstructions}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
