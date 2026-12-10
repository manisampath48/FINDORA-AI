import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, MapPin, PackageCheck, Search, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { fetchSearchableReports } from '../lib/dataService';
import { categoryLabel } from '../lib/matching';
import { parseTimestampMs } from '../lib/analytics';
import { CaseProgressStepper, deriveCaseStage } from './CaseProgressStepper';
import type { AppRoute } from './AppShell';
import {
  ITEM_CATEGORIES,
  type ItemCategory,
  type ItemRecord,
  type ItemStatus,
} from '../types/findora';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (route: AppRoute) => void;
}

type DateRangeFilter = 'all' | '24h' | '7d' | '30d';

const STATUS_OPTIONS: ItemStatus[] = [
  'open',
  'matched',
  'claim_pending',
  'approved',
  'recovered',
  'closed',
];

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  onClose,
  onNavigate,
}) => {
  const { user } = useAuth();
  const { t } = useLanguage();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const [queryText, setQueryText] = useState('');
  const [category, setCategory] = useState<'all' | ItemCategory>('all');
  const [dateRange, setDateRange] = useState<DateRangeFilter>('all');
  const [status, setStatus] = useState<'all' | ItemStatus>('all');
  const [items, setItems] = useState<ItemRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useFocusTrap({
    active: open,
    containerRef: dialogRef,
    initialFocusRef: inputRef,
    onClose,
  });

  useEffect(() => {
    if (!open || !user?.uid) return;
    let active = true;
    setLoading(true);
    setLoadError(null);
    fetchSearchableReports(user.uid)
      .then((list) => {
        if (!active) return;
        setItems(list);
      })
      .catch(() => {
        if (!active) return;
        setLoadError('Unable to load reports right now. Please try again.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, user?.uid]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    const now = Date.now();
    const cutoffMs =
      dateRange === '24h'
        ? now - 24 * 3_600_000
        : dateRange === '7d'
          ? now - 7 * 24 * 3_600_000
          : dateRange === '30d'
            ? now - 30 * 24 * 3_600_000
            : null;

    return items.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (status !== 'all' && item.status !== status) return false;

      if (cutoffMs !== null) {
        const ts = parseTimestampMs(item.eventTime) ?? parseTimestampMs(item.createdAt);
        if (ts === null || ts < cutoffMs) return false;
      }

      if (q) {
        const haystack = [
          item.title,
          item.description,
          item.locationArea,
          item.distinctiveTraits,
          item.extractedAttributes?.brand,
          item.extractedAttributes?.summary,
          ...(item.extractedAttributes?.colors ?? []),
          ...(item.extractedAttributes?.keywords ?? []),
          ...(item.extractedAttributes?.marks ?? []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [items, queryText, category, dateRange, status]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="global-search-heading"
      className="fixed inset-0 z-50 flex items-start justify-center p-4 sm:pt-16 bg-sidebar/55 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="bg-surface border border-border rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[82vh] outline-none"
      >
        {/* Header & Search Input */}
        <div className="p-4 sm:p-5 border-b border-border space-y-3 bg-gradient-to-r from-surface to-surface-cool/45">
          <div className="flex items-center justify-between gap-3">
            <h2 id="global-search-heading" className="text-sm font-bold text-ink">
              {t('search.title')}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('search.close')}
              className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-canvas transition-colors"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="relative">
            <Search
              className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder={t('search.inputPlaceholder')}
              aria-label={t('search.title')}
              className="findora-input w-full pl-9 pr-3 py-2.5 text-sm"
            />
          </div>

          {/* Filter Row: Category, Date, Status */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select
              aria-label="Filter by category"
              value={category}
              onChange={(e) => setCategory(e.target.value as 'all' | ItemCategory)}
              className="findora-input px-3 py-2 text-xs"
            >
              <option value="all">{t('search.categoryAll')}</option>
              {ITEM_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by date"
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as DateRangeFilter)}
              className="findora-input px-3 py-2 text-xs"
            >
              <option value="all">{t('search.dateAll')}</option>
              <option value="24h">{t('search.date24h')}</option>
              <option value="7d">{t('search.date7d')}</option>
              <option value="30d">{t('search.date30d')}</option>
            </select>

            <select
              aria-label="Filter by status"
              value={status}
              onChange={(e) => setStatus(e.target.value as 'all' | ItemStatus)}
              className="findora-input px-3 py-2 text-xs"
            >
              <option value="all">{t('search.statusAll')}</option>
              {STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st.replace('_', ' ')}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Results */}
        <div className="overflow-y-auto flex-1 divide-y divide-border/75">
          {loading ? (
            <div className="p-8 flex items-center justify-center gap-2 text-sm text-muted">
              <Loader2 className="w-4 h-4 animate-spin text-teal-ink" aria-hidden="true" />
              <span>Loading real reports...</span>
            </div>
          ) : loadError ? (
            <div role="alert" className="p-8 text-center text-sm text-error-text">
              {loadError}
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted">{t('search.noResults')}</div>
          ) : (
            filtered.map((item) => {
              const isMine = item.reporterId === user?.uid;
              const { stage, isClosed } = deriveCaseStage(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onNavigate(isMine ? 'my-reports' : 'matches');
                    onClose();
                  }}
                  className="w-full text-left px-4 sm:px-5 py-3.5 hover:bg-canvas/75 transition-colors space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold ${
                            item.type === 'lost'
                              ? 'bg-sidebar text-white'
                              : 'bg-surface-teal text-teal-ink border border-teal/30'
                          }`}
                        >
                          {item.type === 'lost' ? (
                            <Search className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <PackageCheck className="w-3 h-3" aria-hidden="true" />
                          )}
                          {item.type.toUpperCase()}
                        </span>
                        <span className="text-muted">{categoryLabel(item.category)}</span>
                        {isMine && (
                          <span className="text-[11px] font-semibold text-teal-ink">
                            Your report
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-ink mt-1 truncate">{item.title}</p>
                      <p className="text-xs text-muted flex items-center gap-1 mt-0.5 truncate">
                        <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{item.locationArea}</span>
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-muted tabular-nums shrink-0">
                      {new Date(item.eventTime).toLocaleDateString()}
                    </span>
                  </div>
                  <CaseProgressStepper currentStage={stage} isClosed={isClosed} compact />
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 sm:px-5 py-2.5 bg-canvas border-t border-border flex items-center justify-between text-[11px] text-muted">
          <span role="status" aria-live="polite" className="tabular-nums">
            {filtered.length} report{filtered.length === 1 ? '' : 's'} shown
          </span>
          <span>Press Esc to close · Press / anywhere to open</span>
        </div>
      </div>
    </div>
  );
};
