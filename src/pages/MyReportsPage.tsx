import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AlertCircle,
  FolderSearch,
  ImageOff,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchItemMedia,
  fetchPrivateItemDetails,
  fetchUserItemsPaginated,
  runMatchingForItem,
  updateItemStatus,
} from '../lib/dataService';
import { categoryLabel } from '../lib/matching';
import { buildSafeMediaDataUrl } from '../lib/validation';
import { EmptyState, PageSkeleton } from '../components/Skeletons';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { AppRoute } from '../components/AppShell';
import type { ItemRecord, PrivateItemDetails } from '../types/findora';

interface MyReportsPageProps {
  onNavigate: (route: AppRoute) => void;
  initialFilter?: 'all' | 'lost' | 'found';
}

export const MyReportsPage: React.FC<MyReportsPageProps> = ({
  onNavigate,
  initialFilter = 'all',
}) => {
  const { user } = useAuth();
  const [items, setItems] = useState<ItemRecord[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filter, setFilter] = useState<'all' | 'lost' | 'found'>(initialFilter);
  const [search, setSearch] = useState('');
  const [privateMap, setPrivateMap] = useState<Record<string, PrivateItemDetails | null>>({});
  const [photoMap, setPhotoMap] = useState<Record<string, string | null>>({});
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [previewModal, setPreviewModal] = useState<{ title: string; src: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const previewModalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setFilter(initialFilter);
  }, [initialFilter]);

  useFocusTrap({
    active: Boolean(previewModal),
    containerRef: previewModalRef,
    onClose: () => setPreviewModal(null),
  });

  const hydrateItemPhotos = useCallback(async (loadedItems: ItemRecord[]) => {
    const itemsWithPhotos = loadedItems.filter((it) => Boolean(it.hasPhoto || it.mediaId));
    if (itemsWithPhotos.length === 0) return;

    const entries = await Promise.all(
      itemsWithPhotos.map(async (it) => {
        const media = await fetchItemMedia(it.id, it.mediaId);
        const dataUrl = media ? buildSafeMediaDataUrl(media) : null;
        return [it.id, dataUrl] as const;
      })
    );

    setPhotoMap((prev) => {
      const next = { ...prev };
      for (const [id, url] of entries) {
        next[id] = url;
      }
      return next;
    });
  }, []);

  const loadInitial = useCallback(async () => {
    if (!user?.uid) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchUserItemsPaginated(user.uid, 12);
      setItems(res.items);
      setCursor(res.lastDoc);
      setHasMore(res.hasMore);
      void hydrateItemPhotos(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your reports from Firestore.');
    } finally {
      setLoading(false);
    }
  }, [user?.uid, hydrateItemPhotos]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const handleLoadMore = async () => {
    if (!user?.uid || !cursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const res = await fetchUserItemsPaginated(user.uid, 12, cursor);
      setItems((prev) => [...prev, ...res.items]);
      setCursor(res.lastDoc);
      setHasMore(res.hasMore);
      void hydrateItemPhotos(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load more reports.');
    } finally {
      setLoadingMore(false);
    }
  };

  const handleRevealPrivate = async (itemId: string) => {
    if (privateMap[itemId] !== undefined) return;
    setError(null);
    try {
      const details = await fetchPrivateItemDetails(itemId);
      setPrivateMap((prev) => ({ ...prev, [itemId]: details }));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load private details for this report.'
      );
    }
  };

  const handleScanMatches = async (item: ItemRecord) => {
    setBusyId(item.id);
    setFeedback(null);
    setError(null);
    try {
      const count = await runMatchingForItem(item);
      setFeedback(
        count > 0
          ? `Found ${count} new candidate match${count === 1 ? '' : 'es'} for "${item.title}".`
          : `No new qualifying matches found for "${item.title}" right now.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Match scan failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCloseReport = async (item: ItemRecord) => {
    setBusyId(item.id);
    setError(null);
    try {
      await updateItemStatus(item.id, 'closed');
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, status: 'closed' } : it)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to close report right now.');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) return <PageSkeleton />;

  const filtered = items.filter((item) => {
    if (filter !== 'all' && item.type !== filter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.locationArea.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-surface border border-border rounded-xl shadow-xs self-start">
          {(['all', 'lost', 'found'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              aria-pressed={filter === tab}
              onClick={() => setFilter(tab)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors whitespace-nowrap ${
                filter === tab ? 'bg-sidebar text-white' : 'text-muted hover:text-ink'
              }`}
            >
              {tab === 'all' ? 'All Reports' : `${tab} Items`}
            </button>
          ))}
        </div>

        <div className="relative sm:w-72">
          <Search
            className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter your reports..."
            aria-label="Filter your reports"
            className="findora-input w-full pl-9 pr-3 py-2 text-sm"
          />
        </div>
      </div>

      {error && (
        <div
          role="alert"
          aria-live="assertive"
          className="bg-error-bg border border-error/50 rounded-2xl p-4 text-sm text-error-text flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadInitial()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-surface border border-border-strong text-xs font-semibold text-ink hover:border-teal/70 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="findora-surface-teal px-4 py-3 text-sm text-ink flex items-center justify-between gap-3"
        >
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => onNavigate('matches')}
            className="text-xs font-semibold text-teal-ink hover:text-ink underline whitespace-nowrap"
          >
            View Matches
          </button>
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          icon={<FolderSearch className="w-6 h-6" aria-hidden="true" />}
          title="No reports match this view"
          description="Submit a Lost or Found report to store normalized AI attributes and search across opposite-type listings."
          actionLabel={filter === 'found' ? 'Report Found Item' : 'Report Lost Item'}
          onAction={() => onNavigate(filter === 'found' ? 'report-found' : 'report-lost')}
        />
      ) : (
        <div className="space-y-4">
          {filtered.map((item) => {
            const priv = privateMap[item.id];
            const showPhotoSlot = Boolean(item.hasPhoto || item.mediaId);
            const displayImageSrc = showPhotoSlot ? photoMap[item.id] : undefined;

            return (
              <article key={item.id} className="findora-card p-5 sm:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row gap-4 justify-between">
                  <div className="flex gap-4 min-w-0">
                    {showPhotoSlot &&
                      (brokenImages[item.id] || displayImageSrc === null ? (
                        <div className="w-20 h-20 rounded-xl border border-border bg-canvas flex flex-col items-center justify-center text-muted text-[10px] text-center p-1.5 shrink-0">
                          <ImageOff className="w-4 h-4 mb-1" aria-hidden="true" />
                          <span>Photo unavailable</span>
                        </div>
                      ) : displayImageSrc ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewModal({ title: item.title, src: displayImageSrc })
                          }
                          className="shrink-0 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal"
                          aria-label={`Enlarge photo for ${item.title}`}
                        >
                          <img
                            src={displayImageSrc}
                            alt={item.title}
                            loading="lazy"
                            onError={() =>
                              setBrokenImages((prev) => ({ ...prev, [item.id]: true }))
                            }
                            className="w-20 h-20 rounded-xl object-cover border border-border bg-canvas hover:opacity-90 transition-opacity"
                          />
                        </button>
                      ) : (
                        <div className="w-20 h-20 rounded-xl border border-border bg-canvas flex items-center justify-center shrink-0">
                          <Loader2 className="w-4 h-4 animate-spin text-muted" aria-hidden="true" />
                        </div>
                      ))}
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs text-muted">
                        <span className="font-semibold text-ink uppercase">{item.type}</span> ·{' '}
                        {categoryLabel(item.category)} · {item.locationArea} · Status:{' '}
                        <span className="font-semibold text-teal-ink">
                          {item.status.replace('_', ' ')}
                        </span>
                      </p>
                      <h2 className="text-base font-bold text-ink">{item.title}</h2>
                      <p className="text-sm text-muted leading-relaxed">{item.description}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={
                        busyId === item.id ||
                        item.status === 'closed' ||
                        item.status === 'recovered'
                      }
                      onClick={() => void handleScanMatches(item)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-50 text-ink text-xs font-semibold transition-colors shadow-xs whitespace-nowrap"
                    >
                      {busyId === item.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      Scan Matches
                    </button>
                    {item.status !== 'closed' && item.status !== 'recovered' && (
                      <button
                        type="button"
                        disabled={busyId === item.id}
                        onClick={() => void handleCloseReport(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border-strong bg-surface text-xs font-medium text-muted hover:text-error-text hover:border-error/60 transition-colors whitespace-nowrap"
                      >
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        Close Report
                      </button>
                    )}
                  </div>
                </div>

                {/* Extracted Attributes Summary */}
                <div className="pt-3 border-t border-border/80 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted">
                  <span>
                    Analysis:{' '}
                    <strong className="text-ink">{item.extractedAttributes.source}</strong>
                  </span>
                  <span>
                    Brand: <strong className="text-ink">{item.extractedAttributes.brand}</strong>
                  </span>
                  <span>
                    Colors:{' '}
                    <strong className="text-ink">
                      {item.extractedAttributes.colors.join(', ') || 'None'}
                    </strong>
                  </span>
                  <span>
                    Marks:{' '}
                    <strong className="text-ink">
                      {item.extractedAttributes.marks.join(', ') || 'None'}
                    </strong>
                  </span>
                  <span className="font-mono tabular-nums">
                    {new Date(item.eventTime).toLocaleString()}
                  </span>
                </div>

                {/* Owner-only Private Details Disclosure */}
                <div className="pt-1">
                  {priv === undefined ? (
                    <button
                      type="button"
                      onClick={() => void handleRevealPrivate(item.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-ink hover:text-ink transition-colors"
                    >
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      View your private location &amp; hidden detail
                    </button>
                  ) : priv ? (
                    <div className="bg-surface-cool/60 border border-border-cool rounded-xl p-4 text-xs space-y-1">
                      <p className="font-semibold text-ink">
                        Protected Private Record (Visible only to you &amp; authorized staff)
                      </p>
                      <p className="text-ink">
                        Exact address: {priv.exactAddress || 'Not specified'}
                      </p>
                      <p className="text-ink">
                        Hidden detail: {priv.hiddenDetail || 'No hidden detail recorded'}
                      </p>
                      {priv.privateNotes && (
                        <p className="text-muted">Notes: {priv.privateNotes}</p>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-muted">No private details found for this report.</p>
                  )}
                </div>
              </article>
            );
          })}

          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void handleLoadMore()}
                className="px-4 py-2 rounded-xl bg-surface border border-border-strong text-sm font-medium text-ink hover:border-teal/70 disabled:opacity-50 transition-colors shadow-xs"
              >
                {loadingMore ? 'Loading...' : 'Load More Reports'}
              </button>
            </div>
          )}
        </div>
      )}

      {previewModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="photo-preview-heading"
          className="fixed inset-0 z-50 bg-sidebar/70 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setPreviewModal(null)}
        >
          <div
            ref={previewModalRef}
            tabIndex={-1}
            className="bg-surface border border-border rounded-2xl max-w-2xl w-full p-4 space-y-3 shadow-xl outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 id="photo-preview-heading" className="text-sm font-semibold text-ink truncate">
                {previewModal.title}
              </h2>
              <button
                type="button"
                onClick={() => setPreviewModal(null)}
                aria-label="Close photo preview"
                className="p-1.5 rounded-lg text-muted hover:bg-canvas hover:text-ink transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <img
              src={previewModal.src}
              alt={previewModal.title}
              className="w-full max-h-[70vh] object-contain rounded-xl bg-canvas border border-border"
            />
          </div>
        </div>
      )}
    </div>
  );
};
