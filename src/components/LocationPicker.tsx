import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { AlertTriangle, MapPin, Search } from 'lucide-react';
import { getMapsMapId, isMapsConfigured } from '../lib/firebase';

export interface SelectedLocation {
  locationArea: string;
  exactAddress: string;
  lat: number;
  lng: number;
  placeId?: string;
}

interface LocationPickerProps {
  value: SelectedLocation;
  onChange: (next: SelectedLocation) => void;
  label?: string;
  locationAreaError?: string;
}

const DEFAULT_CENTER = { lat: 37.7749, lng: -122.4194 };
const MAP_ID = getMapsMapId() || 'DEMO_MAP_ID';

function usePlacesAutocompleteSuggestions(inputString: string) {
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);

  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const trimmed = inputString.trim();

  useEffect(() => {
    if (!placesLib) return;
    if (trimmed.length < 3) {
      lastFetchedKeyRef.current = null;
      setSuggestions([]);
      setError(null);
      setIsLoading(false);
      return;
    }

    const requestKey = `${trimmed}::${retryCount}`;
    if (lastFetchedKeyRef.current === requestKey) return;

    let cancelled = false;
    let completed = false;

    const timerId = window.setTimeout(() => {
      if (cancelled) return;
      lastFetchedKeyRef.current = requestKey;

      const { AutocompleteSessionToken, AutocompleteSuggestion } = placesLib;
      if (!sessionTokenRef.current) {
        sessionTokenRef.current = new AutocompleteSessionToken();
      }

      setIsLoading(true);
      setError(null);

      AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: trimmed,
        sessionToken: sessionTokenRef.current,
      })
        .then((res: { suggestions: google.maps.places.AutocompleteSuggestion[] }) => {
          if (cancelled) return;
          completed = true;
          setSuggestions(res.suggestions ?? []);
          setIsLoading(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          completed = true;
          setSuggestions([]);
          setIsLoading(false);
          const msg = err instanceof Error ? err.message : String(err);
          if (
            msg.includes('RESOURCE_EXHAUSTED') ||
            msg.includes('OVER_QUERY_LIMIT') ||
            msg.includes('429')
          ) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          setError(
            'Unable to load place suggestions. You can still pin a point directly on the map.'
          );
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      if (!completed && lastFetchedKeyRef.current === requestKey) {
        lastFetchedKeyRef.current = null;
        setIsLoading(false);
      }
    };
  }, [placesLib, trimmed, retryCount]);

  const retry = useCallback(() => {
    lastFetchedKeyRef.current = null;
    setError(null);
    setRetryCount((c) => c + 1);
  }, []);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    lastFetchedKeyRef.current = null;
    setSuggestions([]);
    setError(null);
    setIsLoading(false);
  }, []);

  return { suggestions, isLoading, error, retry, resetSession };
}

const PlacesAutocompleteBox: React.FC<{
  onSelectPlace: (loc: SelectedLocation) => void;
}> = ({ onSelectPlace }) => {
  const placesLib = useMapsLibrary('places');
  const [queryText, setQueryText] = useState('');
  const { suggestions, isLoading, error, retry, resetSession } =
    usePlacesAutocompleteSuggestions(queryText);

  const handleChoose = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    if (!placesLib || !suggestion.placePrediction) return;
    const place = suggestion.placePrediction.toPlace();
    try {
      await place.fetchFields({
        fields: ['displayName', 'formattedAddress', 'location'],
      });
      const loc = place.location;
      if (loc) {
        const formatted = place.formattedAddress || place.displayName || queryText;
        const areaPart = formatted.split(',').slice(0, 2).join(',').trim() || formatted;
        onSelectPlace({
          locationArea: areaPart,
          exactAddress: formatted,
          lat: loc.lat(),
          lng: loc.lng(),
          placeId: suggestion.placePrediction.placeId || undefined,
        });
        setQueryText(formatted);
        resetSession();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('OVER_QUERY_LIMIT')) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      console.error('Place fetchFields failed:', err);
    }
  };

  return (
    <div className="relative">
      <div className="relative">
        <Search
          className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          type="text"
          value={queryText}
          onChange={(e) => setQueryText(e.target.value)}
          placeholder="Search address, transit station, or landmark..."
          aria-label="Search place using Google Maps autocomplete"
          className="findora-input w-full pl-9 pr-3 py-2.5 text-sm"
        />
      </div>

      {isLoading && (
        <p role="status" aria-live="polite" className="text-xs text-muted mt-1">
          Searching places...
        </p>
      )}

      {error && (
        <div
          role="alert"
          aria-live="assertive"
          className="mt-1.5 flex items-center justify-between text-xs text-error-text"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={retry}
            className="underline font-medium text-ink ml-2 whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {suggestions.length > 0 && (
        <ul
          aria-label="Place suggestions"
          className="absolute z-30 mt-1 w-full bg-surface border border-border rounded-xl shadow-lg max-h-56 overflow-y-auto divide-y divide-border/70"
        >
          {suggestions.map((s) => {
            const pred = s.placePrediction;
            if (!pred) return null;
            return (
              <li key={pred.placeId || pred.text.text}>
                <button
                  type="button"
                  onClick={() => void handleChoose(s)}
                  className="w-full text-left px-3 py-2.5 text-sm text-ink hover:bg-canvas flex items-start gap-2 transition-colors"
                >
                  <MapPin className="w-4 h-4 text-teal-ink shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{pred.text.text}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

const MapCameraSync: React.FC<{ lat: number; lng: number; active: boolean }> = ({
  lat,
  lng,
  active,
}) => {
  const map = useMap();
  useEffect(() => {
    if (!map || !active) return;
    map.panTo({ lat, lng });
  }, [map, lat, lng, active]);
  return null;
};

export const LocationPicker: React.FC<LocationPickerProps> = ({
  value,
  onChange,
  label = 'Location',
  locationAreaError,
}) => {
  const [mapFailed, setMapFailed] = useState(false);
  const mapsConfigured = isMapsConfigured();
  const mapsReady = mapsConfigured && !mapFailed;
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const hasCoord =
    Number.isFinite(value.lat) &&
    Number.isFinite(value.lng) &&
    !(value.lat === 0 && value.lng === 0);
  const markerPos = hasCoord ? { lat: value.lat, lng: value.lng } : DEFAULT_CENTER;

  useEffect(() => {
    const onQuota = () => setMapFailed(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="block text-sm font-medium text-ink">{label}</span>
        <span className="text-xs font-mono text-muted tabular-nums">
          {markerPos.lat.toFixed(4)}, {markerPos.lng.toFixed(4)}
        </span>
      </div>

      {mapsReady ? (
        <APIProvider
          apiKey={apiKey}
          libraries={['places', 'marker']}
          onError={() => setMapFailed(true)}
        >
          <div className="space-y-3">
            <PlacesAutocompleteBox onSelectPlace={onChange} />
            <div className="h-72 w-full rounded-xl overflow-hidden border border-border">
              <GoogleMap
                mapId={MAP_ID}
                defaultCenter={markerPos}
                defaultZoom={14}
                gestureHandling="greedy"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                onClick={(ev) => {
                  const latLng = ev.detail.latLng;
                  if (!latLng) return;
                  onChange({
                    ...value,
                    lat: latLng.lat,
                    lng: latLng.lng,
                    locationArea:
                      value.locationArea ||
                      `Pinned area (${latLng.lat.toFixed(3)}, ${latLng.lng.toFixed(3)})`,
                    exactAddress:
                      value.exactAddress ||
                      `Pinned coordinates ${latLng.lat.toFixed(5)}, ${latLng.lng.toFixed(5)}`,
                  });
                }}
              >
                <MapCameraSync lat={markerPos.lat} lng={markerPos.lng} active={hasCoord} />
                <AdvancedMarker
                  position={markerPos}
                  title={value.locationArea || 'Pinned location'}
                >
                  <Pin background="#19BCAF" borderColor="#17243B" glyphColor="#172033" />
                </AdvancedMarker>
              </GoogleMap>
            </div>
            <p className="text-xs text-muted">
              Search a place above or click directly on the map to adjust the pin. Public listings
              only display a generalized area; exact coordinates are stored in your private details.
            </p>
          </div>
        </APIProvider>
      ) : (
        <div className="rounded-xl border border-warning-border bg-warning-bg p-4 text-xs text-warning-ink space-y-2">
          <div className="flex items-center gap-2 font-semibold text-ink">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {mapFailed
                ? 'Interactive map temporarily unavailable'
                : 'Google Maps Platform setup required'}
            </span>
          </div>
          <p className="leading-relaxed">
            {mapFailed
              ? 'Google Maps could not be loaded right now. Enter the general area, exact spot, and coordinates manually below.'
              : 'Configure VITE_GOOGLE_MAPS_API_KEY to enable interactive Places autocomplete and map pinning. You can still enter the location area and coordinates manually below.'}
          </p>
        </div>
      )}

      {/* Always provide editable General Area & Exact Location fields */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label htmlFor="location-area-input" className="block text-xs font-medium text-ink mb-1">
            Public Area / Neighborhood (visible in listings) *
          </label>
          <input
            id="location-area-input"
            type="text"
            required
            maxLength={200}
            value={value.locationArea}
            onChange={(e) => onChange({ ...value, locationArea: e.target.value })}
            placeholder="e.g., Central Station North Concourse"
            aria-invalid={Boolean(locationAreaError)}
            aria-describedby={locationAreaError ? 'location-area-error' : undefined}
            className="findora-input w-full px-3 py-2 text-sm"
          />
          {locationAreaError && (
            <p id="location-area-error" role="alert" className="text-xs text-error-text mt-1">
              {locationAreaError}
            </p>
          )}
        </div>
        <div>
          <label htmlFor="exact-address-input" className="block text-xs font-medium text-ink mb-1">
            Exact Spot / Address (stored privately)
          </label>
          <input
            id="exact-address-input"
            type="text"
            maxLength={300}
            value={value.exactAddress}
            onChange={(e) => onChange({ ...value, exactAddress: e.target.value })}
            placeholder="e.g., Platform 4 bench near coffee kiosk"
            className="findora-input w-full px-3 py-2 text-sm"
          />
        </div>
      </div>

      {!mapsReady && (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="manual-lat" className="block text-xs font-medium text-ink mb-1">
              Latitude
            </label>
            <input
              id="manual-lat"
              type="number"
              min={-90}
              max={90}
              step="0.0001"
              value={value.lat}
              onChange={(e) => onChange({ ...value, lat: Number(e.target.value) || 0 })}
              className="findora-input w-full px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label htmlFor="manual-lng" className="block text-xs font-medium text-ink mb-1">
              Longitude
            </label>
            <input
              id="manual-lng"
              type="number"
              min={-180}
              max={180}
              step="0.0001"
              value={value.lng}
              onChange={(e) => onChange({ ...value, lng: Number(e.target.value) || 0 })}
              className="findora-input w-full px-3 py-2 text-sm font-mono"
            />
          </div>
        </div>
      )}
    </div>
  );
};
