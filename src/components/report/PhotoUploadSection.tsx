import React from 'react';
import { ImagePlus, Loader2, Trash2 } from 'lucide-react';
import type { CompressedImageResult } from '../../lib/imageCompression';

export interface PhotoUploadSectionProps {
  compressedImage: CompressedImageResult | null;
  compressing: boolean;
  submitting: boolean;
  firestoreMediaReady: boolean;
  imageError: string | null;
  onSelectFile: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onRemoveImage: () => void;
}

/**
 * Presentational photo upload and preview control for client-side image compression
 * and Firestore-only media persistence.
 */
export const PhotoUploadSection: React.FC<PhotoUploadSectionProps> = ({
  compressedImage,
  compressing,
  submitting,
  firestoreMediaReady,
  imageError,
  onSelectFile,
  onRemoveImage,
}) => (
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
            onClick={onRemoveImage}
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
          onChange={onSelectFile}
          aria-invalid={Boolean(imageError)}
          aria-describedby={imageError ? 'item-photo-error' : undefined}
          className="sr-only"
        />
      </label>
    )}
    {imageError && (
      <p
        id="item-photo-error"
        role="alert"
        aria-live="assertive"
        className="text-xs text-error-text"
      >
        {imageError}
      </p>
    )}
  </div>
);
