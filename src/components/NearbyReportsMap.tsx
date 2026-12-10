import React, { useEffect, useMemo, useState } from 'react';
import { APIProvider, AdvancedMarker, Map as GoogleMap, Pin } from '@vis.gl/react-google-maps';
import { Info, List, Map as MapIcon, MapPin, PackageCheck, Search } from 'lucide-react';
import { getMapsMapId, isMapsConfigured } from '../lib/firebase';
import { categoryLabel } from '../lib/matching';
import { useLanguage } from '../contexts/LanguageContext';
import type { ItemRecord } from '../types/findora';

interface NearbyReportsMapProps {
  reports: ItemRecord[];
}

/**
 * Computes a tiny deterministic offset within the already-fuzzed ~1.1km area
 * so multiple open reports in the same neighborhood remain individually clickable.
 */
function fuzzedDisplayPosition(item: ItemRecord, index: number): { lat: number; lng: number } {
  let hash = index;
  for (let i = 0; i < item.id.length; i++) {
    hash = (hash * 31 + item.id.charCodeAt(i)) % 1000;
  }
  const offsetLat = ((hash % 11) - 5) * 0.0007;
  const offsetLng = ((Math.floor(hash / 11) % 11) - 5) * 0.0007;
  return {
    lat: Math.round((item.approxLat + offsetLat) * 10000) / 10000,
    lng: Math.round((item.approxLng + offsetLng) * 10000) / 10000,
  };
}

export const NearbyReportsMap: React.FC<NearbyReportsMapProps> = ({ reports }) => {
  const { t } = useLanguage();
  const [mapFailed, setMapFailed] = useState(false);
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const mapId = getMapsMapId();
  const canRenderMap = isMapsConfigured() && mapId.length > 0 && !mapFailed;

  const [viewMode, setViewMode] = useState<'map' | 'list'>(canRenderMap ? 'map' : 'list');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    const onQuota = () => setMapFailed(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  const validReports = useMemo(
    () =>
      reports.filter(
        (r) =>
          Number.isFinite(r.approxLat) &&
          Number.isFinite(r.approxLng) &&
          !(r.approxLat === 0 && r.approxLng === 0)
      ),
    [reports]
  );

  const center = useMemo(() => {
    if (validReports.length === 0) return { lat: 37.7749, lng: -122.4194 };
    const lat = validReports.reduce((sum, r) => sum + r.approxLat, 0) / validReports.length;
    const lng = validReports.reduce((sum, r) => sum + r.approxLng, 0) / validReports.length;
    return { lat, lng };
  }, [validReports]);

  const selectedReport = useMemo(
    () => validReports.find((r) => r.id === selectedId) ?? null,
    [validReports, selectedId]
  );

  const activeView = canRenderMap ? viewMode : 'list';

  return (
    <section
      aria-labelledby="nearby-reports-heading"
      className="bg-surface-cool/70 border border-border-cool rounded-2xl shadow-card p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 rounded-xl bg-surface border border-border-cool text-blue-ink flex items-center justify-center shrink-0 mt-0.5">
            <MapPin className="w-4 h-4" aria-hidden="true" />
          </span>
          <div>
            <h3 id="nearby-reports-heading" className="text-base font-bold tracking-tight text-ink">
              {t('nearby.title')}{' '}
              <span className="font-mono text-sm font-semibold text-muted tabular-nums">
                ({reports.length})
              </span>
            </h3>
            <p className="text-xs text-muted mt-0.5">{t('nearby.subtitle')}</p>
          </div>
        </div>

        {canRenderMap && (
          <div className="inline-flex items-center p-1 bg-surface border border-border rounded-xl self-start">
            <button
              type="button"
              onClick={() => setViewMode('map')}
              aria-pressed={activeView === 'map'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                activeView === 'map'
                  ? 'bg-sidebar text-white'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" aria-hidden="true" />
              {t('nearby.viewMap')}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-pressed={activeView === 'list'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                activeView === 'list'
                  ? 'bg-sidebar text-white'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <List className="w-3.5 h-3.5" aria-hidden="true" />
              {t('nearby.viewList')}
            </button>
          </div>
        )}
      </div>

      {!canRenderMap && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-2 text-xs text-warning-ink bg-warning-bg border border-warning-border rounded-xl px-3.5 py-2.5"
        >
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-warning-ink" aria-hidden="true" />
          <span>{t('nearby.mapFallbackNote')}</span>
        </div>
      )}

      {reports.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-6 text-center text-sm text-muted">
          {t('nearby.empty')}
        </div>
      ) : activeView === 'map' && canRenderMap ? (
        <div className="space-y-3">
          <div className="h-72 w-full rounded-xl overflow-hidden border border-border bg-surface">
            <APIProvider
              apiKey={apiKey}
              libraries={['marker']}
              onError={() => setMapFailed(true)}
            >
              <GoogleMap
                mapId={mapId}
                defaultCenter={center}
                defaultZoom={12}
                gestureHandling="cooperative"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              >
                {validReports.map((item, idx) => {
                  const pos = fuzzedDisplayPosition(item, idx);
                  const isLost = item.type === 'lost';
                  return (
                    <AdvancedMarker
                      key={item.id}
                      position={pos}
                      title={`${isLost ? 'Lost' : 'Found'}: ${item.title} (${item.locationArea})`}
                      onClick={() => setSelectedId(item.id)}
                    >
                      <Pin
                        background={isLost ? '#17243B' : '#19BCAF'}
                        borderColor="#17243B"
                        glyphColor={isLost ? '#FFFFFF' : '#172033'}
                      />
                    </AdvancedMarker>
                  );
                })}
              </GoogleMap>
            </APIProvider>
          </div>

          {/* Accessible legend + selected pin details */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted px-1">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <Search className="w-3.5 h-3.5 text-sidebar" aria-hidden="true" />
                <strong className="text-ink">Navy pin:</strong> Lost report
              </span>
              <span className="inline-flex items-center gap-1.5">
                <PackageCheck className="w-3.5 h-3.5 text-teal-ink" aria-hidden="true" />
                <strong className="text-ink">Teal pin:</strong> Found report
              </span>
            </div>
            <span className="font-mono text-[11px] tabular-nums">Fuzzed ~1.1 km pins</span>
          </div>

          {selectedReport && (
            <div className="rounded-xl border border-border bg-surface p-4 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-ink uppercase">
                  {selectedReport.type} · {categoryLabel(selectedReport.category)}
                </span>
                <span className="font-mono text-muted tabular-nums">
                  ~{selectedReport.approxLat.toFixed(2)}, {selectedReport.approxLng.toFixed(2)}
                </span>
              </div>
              <p className="text-sm font-semibold text-ink">{selectedReport.title}</p>
              <p className="text-muted">{selectedReport.locationArea}</p>
            </div>
          )}
        </div>
      ) : (
        <ul className="divide-y divide-border/80 border border-border rounded-xl bg-surface max-h-80 overflow-y-auto">
          {reports.map((item) => {
            const isLost = item.type === 'lost';
            return (
              <li
                key={item.id}
                className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-canvas/60 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold ${
                        isLost
                          ? 'bg-sidebar text-white'
                          : 'bg-surface-teal text-teal-ink border border-teal/30'
                      }`}
                    >
                      {isLost ? (
                        <Search className="w-3 h-3" aria-hidden="true" />
                      ) : (
                        <PackageCheck className="w-3 h-3" aria-hidden="true" />
                      )}
                      {isLost ? 'Lost' : 'Found'}
                    </span>
                    <span className="text-muted">{categoryLabel(item.category)}</span>
                  </div>
                  <p className="text-sm font-semibold text-ink truncate">{item.title}</p>
                  <p className="text-xs text-muted flex items-center gap-1 truncate">
                    <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{item.locationArea}</span>
                  </p>
                </div>
                <span className="text-[11px] font-mono text-muted tabular-nums shrink-0">
                  ~{item.approxLat.toFixed(2)}, {item.approxLng.toFixed(2)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
