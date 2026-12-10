import {
  LIMITS,
  sanitizeMediaFileName,
  validateFirestoreMedia,
  validateImageUpload,
} from './validation';

export interface CompressedImageResult {
  blob: Blob;
  imageData: string; // Pure Base64 string (<= 500 KB encoded)
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  fileName: string;
  fileSize: number; // Encoded Base64 size in bytes (<= 500 KB)
  width: number;
  height: number;
  previewUrl: string;
}

const TARGET_ENCODED_BYTES = LIMITS.MEDIA_TARGET_BYTES; // ~200 KB
const MAX_ENCODED_BYTES = LIMITS.MEDIA_MAX_ENCODED_BYTES; // 500 KB hard ceiling
const DIMENSION_STEPS = [1024, 800, 640, 480] as const;
const INITIAL_QUALITIES = [0.82, 0.72, 0.62, 0.52, 0.44, 0.36] as const;
const SMALLER_QUALITIES = [0.68, 0.56, 0.46, 0.36] as const;

/**
 * Compresses a selected image file in the browser for direct Firestore storage:
 * - Supports JPG, JPEG, PNG, and WEBP inputs
 * - Converts large PNG/JPEG images into compressed JPEG (or WebP when input is WebP)
 * - Targets ~200 KB encoded size while preserving acceptable visual quality
 * - Strictly enforces a 500 KB maximum encoded size so documents stay well under Firestore's 1 MiB limit
 * - Never saves uncompressed originals
 */
export async function compressImageClientSide(file: File): Promise<CompressedImageResult> {
  const validation = validateImageUpload(file);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid image file.');
  }

  const imageBitmap = await loadImageFromSource(file);

  // Prefer WebP when source is WebP; otherwise encode as compressed JPEG
  const preferredMime: 'image/jpeg' | 'image/webp' =
    file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';

  let bestResult: {
    blob: Blob;
    imageData: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    width: number;
    height: number;
  } | null = null;

  outer: for (const maxSide of DIMENSION_STEPS) {
    const { width, height } = computeTargetDimensions(
      imageBitmap.width,
      imageBitmap.height,
      maxSide
    );
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image processing context is unavailable in this browser.');
    }

    // Paint clean white backdrop so transparent PNGs compress cleanly to JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(imageBitmap, 0, 0, width, height);

    const qualities = maxSide === DIMENSION_STEPS[0] ? INITIAL_QUALITIES : SMALLER_QUALITIES;
    for (const quality of qualities) {
      let encodedMime: 'image/jpeg' | 'image/png' | 'image/webp' = preferredMime;
      let blob = await encodeCanvas(canvas, encodedMime, quality);

      // Some browsers silently fall back to PNG if WebP canvas encoding is unsupported
      if (encodedMime === 'image/webp' && blob.type !== 'image/webp') {
        encodedMime = 'image/jpeg';
        blob = await encodeCanvas(canvas, 'image/jpeg', quality);
      }

      const dataUrl = await blobToDataUrl(blob);
      const commaIdx = dataUrl.indexOf(',');
      const imageData = (commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl).trim();

      if (!bestResult || imageData.length < bestResult.imageData.length) {
        bestResult = { blob, imageData, mimeType: encodedMime, width, height };
      }

      if (imageData.length <= TARGET_ENCODED_BYTES) {
        bestResult = { blob, imageData, mimeType: encodedMime, width, height };
        break outer;
      }
    }
  }

  if (!bestResult || bestResult.blob.size <= 0 || !bestResult.imageData) {
    throw new Error('Failed to compress photograph. Please choose another image.');
  }

  const fileName = sanitizeMediaFileName(file.name, bestResult.mimeType);
  const fileSize = bestResult.imageData.length;

  const mediaValidation = validateFirestoreMedia({
    imageData: bestResult.imageData,
    mimeType: bestResult.mimeType,
    fileName,
    fileSize,
  });

  if (!mediaValidation.valid || fileSize > MAX_ENCODED_BYTES) {
    throw new Error(
      mediaValidation.error ||
        'Compressed image exceeds the 500 KB maximum encoded size limit. Please choose a smaller photograph.'
    );
  }

  return {
    blob: bestResult.blob,
    imageData: bestResult.imageData,
    mimeType: bestResult.mimeType,
    fileName,
    fileSize,
    width: bestResult.width,
    height: bestResult.height,
    previewUrl: `data:${bestResult.mimeType};base64,${bestResult.imageData}`,
  };
}

export const compressImageForFirestore = compressImageClientSide;

function encodeCanvas(
  canvas: HTMLCanvasElement,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
  quality: number
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (!b) reject(new Error('Failed to encode compressed image.'));
        else resolve(b);
      },
      mimeType,
      mimeType === 'image/png' ? undefined : quality
    );
  });
}

export function computeTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  maxSide: number = LIMITS.MEDIA_MAX_DIMENSION
): { width: number; height: number } {
  if (srcWidth <= maxSide && srcHeight <= maxSide) {
    return { width: Math.max(1, Math.round(srcWidth)), height: Math.max(1, Math.round(srcHeight)) };
  }
  const ratio = srcWidth >= srcHeight ? maxSide / srcWidth : maxSide / srcHeight;
  return {
    width: Math.max(1, Math.round(srcWidth * ratio)),
    height: Math.max(1, Math.round(srcHeight * ratio)),
  };
}

function loadImageFromSource(source: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(source);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Unable to decode the selected image file.'));
    };
    img.src = objectUrl;
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to encode compressed image.'));
    };
    reader.onerror = () => reject(new Error('Failed to read compressed image.'));
    reader.readAsDataURL(blob);
  });
}
