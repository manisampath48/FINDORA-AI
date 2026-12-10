import React, { useEffect, useState } from 'react';
import { AlertCircle, Loader2, RotateCcw } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { createItemReport, type ItemSubmissionStage } from '../lib/dataService';
import { verifyFirestoreReady } from '../lib/firebase';
import { compressImageClientSide, type CompressedImageResult } from '../lib/imageCompression';
import { reportItemFormSchema, LIMITS } from '../lib/validation';
import { LocationPicker, type SelectedLocation } from '../components/LocationPicker';
import { PhotoUploadSection } from '../components/report/PhotoUploadSection';
import { PrivateDetailsSection } from '../components/report/PrivateDetailsSection';
import { ReportSuccessView } from '../components/report/ReportSuccessView';
import {
  defaultDateTimeLocal,
  getStageLabel,
  parseSubmitError,
  type ParsedSubmitError,
} from '../components/report/reportErrorUtils';
import { ITEM_CATEGORIES, type ItemCategory, type ItemRecord } from '../types/findora';
import type { AppRoute } from '../components/AppShell';

export interface ReportItemPageProps {
  mode: 'lost' | 'found';
  onNavigate: (route: AppRoute) => void;
  onViewReportsByType?: (filter: 'all' | 'lost' | 'found') => void;
}

/**
 * Container page for submitting Lost or Found item reports with Zod validation,
 * client-side photo compression, server-side Gemini extraction, and atomic Firestore writes.
 */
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
    aiNote?: string;
  } | null>(null);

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
    const parsed = reportItemFormSchema.safeParse({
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
    });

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

  const stageLabel = getStageLabel(submitting, stage, Boolean(compressedImage));

  if (createdResult) {
    return (
      <ReportSuccessView
        mode={mode}
        item={createdResult.item}
        matchesCreated={createdResult.matchesCreated}
        mediaPreviewUrl={createdResult.mediaPreviewUrl}
        aiNote={createdResult.aiNote}
        onNavigate={onNavigate}
        onViewReportsByType={onViewReportsByType}
        onReset={() => {
          setCreatedResult(null);
          setTitle('');
          setDescription('');
          setDistinctiveTraits('');
          setHiddenDetail('');
          setPrivateNotes('');
          setCompressedImage(null);
        }}
      />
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
                  isLost
                    ? 'e.g., Matte black wireless earbuds case'
                    : 'e.g., Silver laptop in navy sleeve'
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

          <PhotoUploadSection
            compressedImage={compressedImage}
            compressing={compressing}
            submitting={submitting}
            firestoreMediaReady={firestoreMediaReady}
            imageError={imageError}
            onSelectFile={(e) => void handleImageSelect(e)}
            onRemoveImage={() => {
              setCompressedImage(null);
              setSubmitError(null);
            }}
          />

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
              <label
                htmlFor="distinctive-traits"
                className="block text-sm font-medium text-ink mb-1.5"
              >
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

          <div className="pt-4 border-t border-border">
            <LocationPicker
              value={location}
              onChange={setLocation}
              label={isLost ? 'Last-Seen Location *' : 'Found Location *'}
              locationAreaError={fieldErrors.locationArea}
            />
          </div>

          <PrivateDetailsSection
            isLost={isLost}
            hiddenDetail={hiddenDetail}
            privateNotes={privateNotes}
            onHiddenDetailChange={setHiddenDetail}
            onPrivateNotesChange={setPrivateNotes}
          />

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
