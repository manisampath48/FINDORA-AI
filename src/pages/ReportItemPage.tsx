import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ImageOff,
  ImagePlus,
  Loader2,
  Lock,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  createItemReport,
  ItemSubmissionError,
  type ItemSubmissionStage,
} from '../lib/dataService';
import { verifyFirestoreReady } from '../lib/firebase';
import { compressImageClientSide, type CompressedImageResult } from '../lib/imageCompression';
import { reportItemFormSchema, LIMITS } from '../lib/validation';
import { LocationPicker, type SelectedLocation } from '../components/LocationPicker';
import { ITEM_CATEGORIES, type ItemCategory, type ItemRecord } from '../types/findora';
import type { AppRoute } from '../components/AppShell';

interface ReportItemPageProps {
  mode: 'lost' | 'found';
  onNavigate: (route: AppRoute) => void;
  onViewReportsByType?: (filter: 'all' | 'lost' | 'found') => void;
}

interface ParsedSubmitError {
  message: string;
  code?: string;
  canRetry: boolean;
}

function defaultDateTimeLocal(): string {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  const local = new Date(now.getTime() - offset * 60_000);
  return local.toISOString().slice(0, 16);
}

function parseSubmitError(err: unknown): ParsedSubmitError {
  if (err instanceof ItemSubmissionError) {
    return {
      message: err.message,
      code: err.code,
      canRetry: err.code !== 'UNAUTHENTICATED',
    };
  }

  if (err instanceof Error) {
    if (err.message.startsWith('{') && err.message.includes('"operationType"')) {
      try {
        const parsed = JSON.parse(err.message) as { error?: string };
        const raw = parsed.error || 'Permission denied or network failure.';
        if (raw.toLowerCase().includes('permission') || raw.toLowerCase().includes('insufficient')) {
          return {
            message:
              'Firestore permission denied while saving your item report. Ensure you are signed in with a verified Google account and retry.',
            code: 'firestore/permission-denied',
            canRetry: true,
          };
        }
        return {
          message: `Firestore submission failed (${raw}). No partial records were saved.`,
          code: 'firestore/write-failed',
          canRetry: true,
        };
      } catch {
        // Fall through to generic message
      }
    }

    return {
      message: err.message,
      canRetry: true,
    };
  }

  return {
    message: 'Failed to submit item report. Please verify inputs and retry.',
    canRetry: true,
  };
}

export const ReportItemPage: React.FC<ReportItemPageProps> = ({
  mode,
  onNavigate,
  onViewReportsByType,
}) => {
  const { user, profile } = useAuth();
  const { language } = useLanguage();
  const isLost = mode === 'lost';

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ItemCategory>('electronics');
  const [description, setDescription] = useState('');
  const [eventTime, setEventTime] = useState(defaultDateTimeLocal());
  const [location, setLocation] = useState<SelectedLocation>({
    locationArea: '',
    exactAddress: '',
    lat: 37.7749,
    lng: -122.4194,
  });
  const [distinctiveTraits, setDistinctiveTraits] = useState('');
  const [hiddenDetail, setHiddenDetail] = useState('');
  const [privateNotes, setPrivateNotes] = useState('');

  const [compressedImage, setCompressedImage] = useState<CompressedImageResult | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [firestoreMediaReady, setFirestoreMediaReady] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<ParsedSubmitError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [stage, setStage] = useState<ItemSubmissionStage | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    item: ItemRecord;
    matchesCreated: number;
    mediaPreviewUrl?: string;
  } | null>(null);
  const [confirmationImageBroken, setConfirmationImageBroken] = useState(false);

  useEffect(() => {
    let active = true;
    if (!user?.uid) {
      setFirestoreMediaReady(false);
      return;
    }

    verifyFirestoreReady(user.uid)
      .then((ready) => {
        if (active) setFirestoreMediaReady(ready);
      })
      .catch(() => {
        if (active) setFirestoreMediaReady(false);
      });

    return () => {
      active = false;
    };
  }, [user?.uid]);

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setImageError(null);
    setSubmitError(null);
    if (!file) return;
    setCompressing(true);
    try {
      const result = await compressImageClientSide(file);
      setCompressedImage(result);
    } catch (err) {
      setCompressedImage(null);
      setImageError(err instanceof Error ? err.message : 'Unable to process image.');
    } finally {
      setCompressing(false);
      e.target.value = '';
    }
  };

  const executeSubmission = async () => {
    if (!user) {
      setSubmitError({
        message: 'You must be signed in with Google to submit a report.',
        code: 'UNAUTHENTICATED',
        canRetry: false,
      });
      return;
    }

    setFieldErrors({});
    setSubmitError(null);

    const parsedEventMs = eventTime ? Date.parse(eventTime) : Number.NaN;
    const isoEventTime = !Number.isNaN(parsedEventMs) ? new Date(parsedEventMs).toISOString() : '';
    const candidatePayload = {
      type: mode,
      title,
      category,
      description,
      eventTime: isoEventTime,
      locationArea: location.locationArea,
      exactAddress: location.exactAddress,
      lat: location.lat,
      lng: location.lng,
      placeId: location.placeId,
      distinctiveTraits,
      hiddenDetail,
      privateNotes,
    };

    const parsed = reportItemFormSchema.safeParse(candidatePayload);
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] || 'form');
        if (!nextErrors[key]) nextErrors[key] = issue.message;
      }
      setFieldErrors(nextErrors);
      return;
    }

    setSubmitting(true);
    setStage('analyzing_ai');

    try {
      const res = await createItemReport({
        uid: user.uid,
        reporterName: profile?.name || user.displayName || 'Verified Member',
        formValues: parsed.data,
        compressedImage,
        originalLanguage: language,
        onStageChange: (nextStage) => setStage(nextStage),
      });
      setConfirmationImageBroken(false);
      setCreatedResult(res);
    } catch (err) {
      setSubmitError(parseSubmitError(err));
    } finally {
      setSubmitting(false);
      setStage(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void executeSubmission();
  };

  const stageLabel = (() => {
    if (!submitting) {
      return 'Gemini attribute extraction runs securely on the server; reports and compressed photos save atomically to Firestore.';
    }
    switch (stage) {
      case 'analyzing_ai':
        return compressedImage
          ? 'Running multimodal Gemini visual & text extraction...'
          : 'Running text-only Gemini attribute extraction...';
      case 'saving_firestore':
        return compressedImage
          ? 'Saving item report and compressed photograph to Firestore...'
          : 'Saving item report to Firestore...';
      case 'scanning_matches':
        return 'Scanning opposite-type listings for potential matches...';
      default:
        return 'Processing report...';
    }
  })();

  if (createdResult) {
    const { item, matchesCreated, mediaPreviewUrl } = createdResult;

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
            {mediaPreviewUrl && (
              confirmationImageBroken ? (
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
              )
            )}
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
              Private clue: {item.hasPrivateClue ? 'Stored securely in private subcollection' : 'None'}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-border-cool bg-surface-cool/55 p-4 text-sm text-ink">
          {matchesCreated > 0 ? (
            <p>
              FINDORA AI discovered{' '}
              <strong className="font-semibold tabular-nums">{matchesCreated}</strong> potential
              match{matchesCreated === 1 ? '' : 'es'} with grounded evidence.
            </p>
          ) : (
            <p className="text-muted">
              No matching {isLost ? 'found' : 'lost'} listings qualified yet. Future opposite-type
              reports will automatically be checked against this listing.
            </p>
          )}
        </div>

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
            onClick={() => {
              setCreatedResult(null);
              setTitle('');
              setDescription('');
              setDistinctiveTraits('');
              setHiddenDetail('');
              setPrivateNotes('');
              setCompressedImage(null);
            }}
            className="px-4 py-2.5 rounded-xl bg-surface border border-border-strong hover:border-ink/40 text-ink font-medium text-sm transition-colors whitespace-nowrap"
          >
            File Another Report
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="max-w-3xl space-y-6">
      <div className="findora-card overflow-hidden">
        <div className="bg-gradient-to-r from-surface via-surface to-surface-cool/70 border-b border-border px-6 sm:px-8 py-6">
          <h2 className="text-xl font-bold tracking-tight text-ink">
            {isLost ? 'Report a Lost Item' : 'Report a Found Item'}
          </h2>
          <p className="text-sm text-muted mt-1 leading-relaxed">
            {isLost
              ? 'Describe what you lost. Photos are optional — FINDORA matches accurately from text alone as well as images.'
              : 'Log an item you found. Keep one non-obvious detail in the private section below to verify the true owner later.'}
          </p>
        </div>

        <div className="p-6 sm:p-8 space-y-6">
          {submitError && (
            <div
              role="alert"
              aria-live="assertive"
              className="rounded-xl border border-error/50 bg-error-bg p-4 text-sm text-error-text space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1 min-w-0">
                  <p className="font-semibold text-ink">Report submission failed</p>
                  <p className="text-sm text-error-text">{submitError.message}</p>
                  {submitError.code && (
                    <p className="text-xs font-mono text-muted">Error code: {submitError.code}</p>
                  )}
                </div>
              </div>

              {submitError.canRetry && (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void executeSubmission()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sidebar hover:bg-sidebar-hover text-white text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    Retry Submission
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Item Name & Category */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="item-title" className="block text-sm font-medium text-ink mb-1.5">
                Item Name *
              </label>
              <input
                id="item-title"
                type="text"
                required
                maxLength={LIMITS.TITLE_MAX}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  isLost ? 'e.g., Matte black wireless earbuds case' : 'e.g., Silver laptop in navy sleeve'
                }
                aria-invalid={Boolean(fieldErrors.title)}
                aria-describedby={fieldErrors.title ? 'item-title-error' : undefined}
                className="findora-input w-full px-3.5 py-2.5 text-sm"
              />
              {fieldErrors.title && (
                <p id="item-title-error" role="alert" className="text-xs text-error-text mt-1">
                  {fieldErrors.title}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="item-category" className="block text-sm font-medium text-ink mb-1.5">
                Category *
              </label>
              <select
                id="item-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as ItemCategory)}
                className="findora-input w-full px-3.5 py-2.5 text-sm"
              >
                {ITEM_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Description */}
          <div>
            <label htmlFor="item-description" className="block text-sm font-medium text-ink mb-1.5">
              Public Description *
            </label>
            <textarea
              id="item-description"
              rows={4}
              required
              maxLength={LIMITS.DESCRIPTION_MAX}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe color, brand, size, material, and condition without revealing secret ownership details..."
              aria-invalid={Boolean(fieldErrors.description)}
              aria-describedby={
                fieldErrors.description ? 'item-description-error' : 'item-description-hint'
              }
              className="findora-input w-full px-3.5 py-2.5 text-sm"
            />
            <div className="flex justify-between mt-1">
              {fieldErrors.description ? (
                <p id="item-description-error" role="alert" className="text-xs text-error-text">
                  {fieldErrors.description}
                </p>
              ) : (
                <span id="item-description-hint" className="text-xs text-muted">
                  Minimum 10 characters.
                </span>
              )}
              <span className="text-xs text-muted tabular-nums">
                {description.length}/{LIMITS.DESCRIPTION_MAX}
              </span>
            </div>
          </div>

          {/* Clean Image Upload Component (Browser Compression + Firestore Media Storage) */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="block text-sm font-medium text-ink">
                Item Photo (Optional — JPG, JPEG, PNG, or WEBP)
              </span>
              {firestoreMediaReady && (
                <span className="text-xs text-teal-ink font-medium">
                  Images are securely compressed and stored.
                </span>
              )}
            </div>

            {compressedImage ? (
              <div className="p-4 border border-border rounded-xl bg-surface-teal/45">
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                  <img
                    src={compressedImage.previewUrl}
                    alt="Selected item preview"
                    className="w-24 h-24 rounded-xl object-cover border border-border bg-surface shrink-0"
                  />
                  <div className="flex-1 text-xs text-muted space-y-1 min-w-0">
                    <p className="font-semibold text-ink truncate">{compressedImage.fileName}</p>
                    <p className="font-mono tabular-nums">
                      {compressedImage.width} × {compressedImage.height}px ·{' '}
                      {Math.max(1, Math.round(compressedImage.fileSize / 1024))} KB encoded ·{' '}
                      {compressedImage.mimeType}
                    </p>
                    <p className="text-muted">
                      Compressed in your browser and ready to save with your report.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setCompressedImage(null);
                      setSubmitError(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border-strong bg-surface text-xs font-medium text-error-text hover:bg-error-bg disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Remove photo
                  </button>
                </div>
              </div>
            ) : (
              <label
                htmlFor="item-photo-input"
                className="flex items-center justify-center gap-3 px-4 py-6 border border-dashed border-border-strong rounded-xl bg-canvas/70 hover:bg-surface-teal/40 hover:border-teal/60 focus-within:ring-2 focus-within:ring-teal cursor-pointer transition-colors"
              >
                <span className="w-9 h-9 rounded-xl bg-surface border border-border flex items-center justify-center text-teal-ink shrink-0">
                  {compressing ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ImagePlus className="w-4 h-4" aria-hidden="true" />
                  )}
                </span>
                <span className="text-sm text-ink font-medium">
                  {compressing
                    ? 'Compressing image (~200 KB target)...'
                    : 'Upload JPG, JPEG, PNG, or WEBP (max 5 MB original)'}
                </span>
                <input
                  id="item-photo-input"
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                  onChange={(e) => void handleImageSelect(e)}
                  aria-invalid={Boolean(imageError)}
                  aria-describedby={imageError ? 'item-photo-error' : undefined}
                  className="sr-only"
                />
              </label>
            )}
            {imageError && (
              <p id="item-photo-error" role="alert" aria-live="assertive" className="text-xs text-error-text">
                {imageError}
              </p>
            )}
          </div>

          {/* Date/Time & Distinctive Traits */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="event-time" className="block text-sm font-medium text-ink mb-1.5">
                {isLost ? 'Last-Seen Date & Time *' : 'Found Date & Time *'}
              </label>
              <input
                id="event-time"
                type="datetime-local"
                required
                value={eventTime}
                onChange={(e) => setEventTime(e.target.value)}
                aria-invalid={Boolean(fieldErrors.eventTime)}
                aria-describedby={fieldErrors.eventTime ? 'event-time-error' : undefined}
                className="findora-input w-full px-3.5 py-2.5 text-sm"
              />
              {fieldErrors.eventTime && (
                <p id="event-time-error" role="alert" className="text-xs text-error-text mt-1">
                  {fieldErrors.eventTime}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="distinctive-traits" className="block text-sm font-medium text-ink mb-1.5">
                {isLost ? 'Distinctive Characteristics' : 'Visible Characteristics'}
              </label>
              <input
                id="distinctive-traits"
                type="text"
                maxLength={LIMITS.TRAITS_MAX}
                value={distinctiveTraits}
                onChange={(e) => setDistinctiveTraits(e.target.value)}
                placeholder="e.g., Small dent on left hinge, braided USB-C cable"
                className="findora-input w-full px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>

          {/* Google Maps Location Picker */}
          <div className="pt-4 border-t border-border">
            <LocationPicker
              value={location}
              onChange={setLocation}
              label={isLost ? 'Last-Seen Location *' : 'Found Location *'}
              locationAreaError={fieldErrors.locationArea}
            />
          </div>

          {/* Protected Private Details Subcollection Section */}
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
                onChange={(e) => setHiddenDetail(e.target.value)}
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
                onChange={(e) => setPrivateNotes(e.target.value)}
                placeholder="e.g., Currently stored safely at desk until hub drop-off"
                className="findora-input w-full px-3.5 py-2 text-sm"
              />
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-4">
            <span role="status" className="text-xs text-muted" aria-live="polite">
              {stageLabel}
            </span>
            <button
              type="submit"
              disabled={submitting || compressing}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal hover:bg-teal-hover disabled:opacity-60 text-ink font-semibold text-sm transition-colors shadow-xs whitespace-nowrap"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              {submitting
                ? stage === 'saving_firestore'
                  ? 'Saving Report...'
                  : 'Analyzing & Saving...'
                : isLost
                  ? 'Submit Lost Report'
                  : 'Submit Found Report'}
            </button>
          </div>
        </div>
      </div>
    </form>
  );
};
