import { z } from 'zod';
import { MEDIA_CONFIG } from '../config/appConfig.ts';
import type { ItemCategory, NotificationEventType } from '../types/findora';

export const ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export const LIMITS = {
  NAME_MAX: 120,
  TITLE_MIN: 3,
  TITLE_MAX: 120,
  DESCRIPTION_MIN: 10,
  DESCRIPTION_MAX: 2000,
  LOCATION_MIN: 2,
  LOCATION_MAX: 200,
  EXACT_ADDRESS_MAX: 300,
  TRAITS_MAX: 1000,
  HIDDEN_DETAIL_MAX: 1000,
  PRIVATE_NOTES_MAX: 1000,
  ANSWER_MIN: 2,
  ANSWER_MAX: 500,
  REVIEWER_NOTES_MAX: 500,
  HANDOVER_SLOT_MAX: 120,
  COORDINATION_NOTE_MAX: 500,
  CONTACT_SHARED_MAX: 200,
  IMAGE_MAX_BYTES: MEDIA_CONFIG.MAX_RAW_FILE_BYTES, // 5 MB raw upload cap before browser compression
  IMAGE_ALLOWED_MIME: MEDIA_CONFIG.ALLOWED_MIME_TYPES,
  MEDIA_MAX_DIMENSION: MEDIA_CONFIG.MAX_DIMENSION_PX,
  MEDIA_TARGET_BYTES: MEDIA_CONFIG.TARGET_ENCODED_BYTES, // ~200 KB target encoded size
  MEDIA_MAX_ENCODED_BYTES: MEDIA_CONFIG.MAX_ENCODED_CHARS, // 500 KB strict maximum encoded size for Firestore (< 1 MiB doc limit)
} as const;

export const itemCategorySchema = z.enum([
  'electronics',
  'wallets_ids',
  'keys',
  'bags',
  'jewelry_watches',
  'clothing',
  'documents',
  'other',
]);

export const reportItemFormSchema = z.object({
  type: z.enum(['lost', 'found']),
  title: z
    .string()
    .trim()
    .min(LIMITS.TITLE_MIN, `Item name must be at least ${LIMITS.TITLE_MIN} characters.`)
    .max(LIMITS.TITLE_MAX, `Item name cannot exceed ${LIMITS.TITLE_MAX} characters.`),
  category: itemCategorySchema,
  description: z
    .string()
    .trim()
    .min(
      LIMITS.DESCRIPTION_MIN,
      `Description must be at least ${LIMITS.DESCRIPTION_MIN} characters.`
    )
    .max(LIMITS.DESCRIPTION_MAX, `Description cannot exceed ${LIMITS.DESCRIPTION_MAX} characters.`),
  eventTime: z
    .string()
    .trim()
    .min(1, 'Date and time is required.')
    .refine((val) => !Number.isNaN(Date.parse(val)), 'Please enter a valid date and time.')
    .refine(
      (val) => Date.parse(val) <= Date.now() + 5 * 60 * 1000,
      'Date and time cannot be in the future.'
    ),
  locationArea: z
    .string()
    .trim()
    .min(LIMITS.LOCATION_MIN, 'General location area is required.')
    .max(LIMITS.LOCATION_MAX, `Location area cannot exceed ${LIMITS.LOCATION_MAX} characters.`),
  exactAddress: z
    .string()
    .trim()
    .max(
      LIMITS.EXACT_ADDRESS_MAX,
      `Exact address cannot exceed ${LIMITS.EXACT_ADDRESS_MAX} characters.`
    ),
  lat: z.number().min(-90, 'Invalid latitude').max(90, 'Invalid latitude'),
  lng: z.number().min(-180, 'Invalid longitude').max(180, 'Invalid longitude'),
  placeId: z.string().trim().max(256).optional(),
  distinctiveTraits: z
    .string()
    .trim()
    .max(LIMITS.TRAITS_MAX, `Characteristics cannot exceed ${LIMITS.TRAITS_MAX} characters.`),
  hiddenDetail: z
    .string()
    .trim()
    .max(
      LIMITS.HIDDEN_DETAIL_MAX,
      `Private identifying detail cannot exceed ${LIMITS.HIDDEN_DETAIL_MAX} characters.`
    ),
  privateNotes: z
    .string()
    .trim()
    .max(
      LIMITS.PRIVATE_NOTES_MAX,
      `Private notes cannot exceed ${LIMITS.PRIVATE_NOTES_MAX} characters.`
    ),
});

export type ReportItemFormValues = z.infer<typeof reportItemFormSchema>;

export const claimAnswersSchema = z.object({
  answers: z
    .array(
      z
        .string()
        .trim()
        .min(LIMITS.ANSWER_MIN, 'Please provide a specific answer.')
        .max(LIMITS.ANSWER_MAX, `Answer cannot exceed ${LIMITS.ANSWER_MAX} characters.`)
    )
    .length(3, 'All 3 verification questions must be answered.'),
});

export const hubFormSchema = z.object({
  name: z.string().trim().min(3, 'Hub name is required.').max(150),
  address: z.string().trim().min(5, 'Hub address is required.').max(300),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  hours: z.string().trim().min(3, 'Operating hours are required.').max(160),
  contactInstructions: z.string().trim().min(5, 'Contact instructions are required.').max(500),
});

const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp)$/i;

export function validateImageUpload(file: File): { valid: boolean; error?: string } {
  const mimeAllowed = LIMITS.IMAGE_ALLOWED_MIME.includes(
    file.type as (typeof LIMITS.IMAGE_ALLOWED_MIME)[number]
  );
  const extAllowed = !file.name || ALLOWED_IMAGE_EXTENSIONS.test(file.name);
  if (!mimeAllowed || !extAllowed) {
    return {
      valid: false,
      error: 'Unsupported image format. Please choose a JPG, JPEG, PNG, or WEBP file.',
    };
  }
  if (file.size <= 0) {
    return { valid: false, error: 'Selected image file is empty.' };
  }
  if (file.size > LIMITS.IMAGE_MAX_BYTES) {
    return { valid: false, error: 'File is too large. Maximum allowed image size is 5 MB.' };
  }
  return { valid: true };
}

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export function sanitizeMediaFileName(
  originalName: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
): string {
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  const baseWithoutExt = (originalName || 'item-photo')
    .replace(/\.[^/.]+$/, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 64);

  const safeBase = baseWithoutExt || 'item_photo';
  return `${safeBase}.${ext}`;
}

export function estimateBase64ByteSize(base64: string): number {
  const cleaned = base64.trim();
  if (!cleaned) return 0;
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

export function validateFirestoreMedia(payload: {
  imageData: string;
  mimeType: string;
  fileName: string;
  fileSize: number;
}): { valid: boolean; error?: string } {
  if (
    !LIMITS.IMAGE_ALLOWED_MIME.includes(
      payload.mimeType as (typeof LIMITS.IMAGE_ALLOWED_MIME)[number]
    )
  ) {
    return {
      valid: false,
      error: 'Unsupported image format. Only JPG, JPEG, PNG, and WEBP photographs are allowed.',
    };
  }

  const base64 = payload.imageData.trim();
  if (!base64 || !BASE64_PATTERN.test(base64)) {
    return {
      valid: false,
      error: 'Compressed image data is invalid or empty. Please choose another photograph.',
    };
  }

  const decodedBytes = estimateBase64ByteSize(base64);
  if (!Number.isFinite(payload.fileSize) || payload.fileSize <= 0 || decodedBytes <= 0) {
    return {
      valid: false,
      error: 'Compressed image is empty. Please choose another photograph.',
    };
  }

  if (
    base64.length > LIMITS.MEDIA_MAX_ENCODED_BYTES ||
    payload.fileSize > LIMITS.MEDIA_MAX_ENCODED_BYTES
  ) {
    return {
      valid: false,
      error:
        'Compressed image exceeds the 500 KB maximum encoded size limit. Please choose a smaller photograph.',
    };
  }

  const cleanedName = payload.fileName.trim();
  if (!cleanedName || cleanedName.length > 128) {
    return {
      valid: false,
      error: 'Image file name is invalid.',
    };
  }

  return { valid: true };
}

export function buildSafeMediaDataUrl(media: {
  mimeType: string;
  imageData: string;
}): string | null {
  if (
    !LIMITS.IMAGE_ALLOWED_MIME.includes(
      media.mimeType as (typeof LIMITS.IMAGE_ALLOWED_MIME)[number]
    )
  ) {
    return null;
  }
  const cleaned = (media.imageData || '').trim();
  if (
    !cleaned ||
    cleaned.length > LIMITS.MEDIA_MAX_ENCODED_BYTES ||
    !BASE64_PATTERN.test(cleaned)
  ) {
    return null;
  }
  return `data:${media.mimeType};base64,${cleaned}`;
}

export function sanitizeText(value: string, maxLength: number): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Masks untrusted claimant answers before sending to an LLM so prompt injection
 * instructions inside user answers cannot override system instructions.
 */
export function neutralizeUntrustedAnswer(answer: string): string {
  const cleaned = sanitizeText(answer, LIMITS.ANSWER_MAX)
    .replace(/```/g, "'''")
    .replace(/<\/?[a-zA-Z][^>]*>/g, '');
  return cleaned;
}

/**
 * Rounds coordinates to ~1.1km precision for public item documents while exact
 * coordinates stay isolated inside the protected private subcollection.
 */
export function approximateCoordinate(coord: number): number {
  return Math.round(coord * 100) / 100;
}

export function buildMatchId(lostItemId: string, foundItemId: string): string {
  return `${lostItemId}__${foundItemId}`;
}

export function buildNotificationDedupeKey(
  userId: string,
  matchId: string,
  eventType: NotificationEventType
): string {
  const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const safeMatch = matchId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return `${safeUser}__${safeMatch}__${eventType}`;
}

export function normalizeCategory(raw: string): ItemCategory {
  const normalized = raw.toLowerCase().trim();
  const map: Record<string, ItemCategory> = {
    electronics: 'electronics',
    phone: 'electronics',
    laptop: 'electronics',
    earbuds: 'electronics',
    headphones: 'electronics',
    tablet: 'electronics',
    camera: 'electronics',
    wallets_ids: 'wallets_ids',
    wallet: 'wallets_ids',
    id: 'wallets_ids',
    passport: 'wallets_ids',
    card: 'wallets_ids',
    keys: 'keys',
    key: 'keys',
    fob: 'keys',
    bags: 'bags',
    bag: 'bags',
    backpack: 'bags',
    luggage: 'bags',
    purse: 'bags',
    jewelry_watches: 'jewelry_watches',
    watch: 'jewelry_watches',
    jewelry: 'jewelry_watches',
    ring: 'jewelry_watches',
    clothing: 'clothing',
    jacket: 'clothing',
    glasses: 'clothing',
    eyewear: 'clothing',
    documents: 'documents',
    book: 'documents',
    notebook: 'documents',
    other: 'other',
  };
  return map[normalized] ?? 'other';
}
