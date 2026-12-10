import type { ExtractedAttributes, ItemRecord, MatchWeights } from '../types/findora';
import { MATCHING_CONFIG } from '../config/appConfig.ts';

/**
 * Default weighted scoring coefficients for grounded candidate matching.
 */
export const DEFAULT_MATCH_WEIGHTS: MatchWeights = { ...MATCHING_CONFIG.DEFAULT_WEIGHTS };

/** Maximum number of shortlisted opposite-type candidates returned per scan. */
export const CANDIDATE_LIMIT = MATCHING_CONFIG.CANDIDATE_LIMIT;

/** Default geographic matching radius in kilometers. */
export const DEFAULT_RADIUS_KM = MATCHING_CONFIG.DEFAULT_RADIUS_KM;

/** Default temporal compatibility window in days. */
export const DEFAULT_TIME_WINDOW_DAYS = MATCHING_CONFIG.DEFAULT_TIME_WINDOW_DAYS;

/** Minimum total match score required to surface and persist a match. */
export const MATCH_SCORE_THRESHOLD = MATCHING_CONFIG.SCORE_THRESHOLD;

const COLOR_SYNONYMS: Record<string, string> = {
  charcoal: 'black',
  obsidian: 'black',
  jet: 'black',
  midnight: 'navy',
  crimson: 'red',
  burgundy: 'red',
  scarlet: 'red',
  cobalt: 'blue',
  azure: 'blue',
  emerald: 'green',
  olive: 'green',
  ivory: 'white',
  cream: 'white',
  pearl: 'white',
  champagne: 'gold',
  graphite: 'gray',
  grey: 'gray',
  slate: 'gray',
  titanium: 'silver',
  chrome: 'silver',
  tan: 'brown',
  cognac: 'brown',
  espresso: 'brown',
};

const STOP_WORDS = new Set([
  'the',
  'and',
  'with',
  'that',
  'this',
  'from',
  'near',
  'lost',
  'found',
  'item',
  'have',
  'been',
  'was',
  'were',
]);

/**
 * Normalizes a free-text color string into a canonical base color token.
 */
export function normalizeColor(color: string): string {
  const cleaned = color
    .toLowerCase()
    .trim()
    .replace(/[^a-z\s]/g, '');
  if (!cleaned) return '';
  for (const [synonym, canonical] of Object.entries(COLOR_SYNONYMS)) {
    if (cleaned.includes(synonym)) return canonical;
  }
  return cleaned;
}

/**
 * Lowercases and removes non-alphanumeric punctuation from an attribute token.
 */
export function normalizeToken(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Deduplicates, truncates, and normalizes extracted item attributes into a bounded schema.
 */
export function normalizeAttributes(attrs: ExtractedAttributes): ExtractedAttributes {
  const colors = Array.from(
    new Set((attrs.colors ?? []).map((c) => normalizeColor(c).slice(0, 40)).filter(Boolean))
  ).slice(0, 8);
  const materials = Array.from(
    new Set((attrs.materials ?? []).map((m) => normalizeToken(m).slice(0, 60)).filter(Boolean))
  ).slice(0, 8);
  const marks = Array.from(
    new Set((attrs.marks ?? []).map((m) => normalizeToken(m).slice(0, 100)).filter(Boolean))
  ).slice(0, 10);
  const keywords = Array.from(
    new Set((attrs.keywords ?? []).map((k) => normalizeToken(k).slice(0, 60)).filter(Boolean))
  ).slice(0, 15);

  const normalizedBrand = normalizeToken(attrs.brand || '').slice(0, 80) || 'unknown';
  const normalizedShape = normalizeToken(attrs.shape || '').slice(0, 80) || 'unspecified';

  return {
    category: attrs.category,
    colors,
    brand: normalizedBrand,
    shape: normalizedShape,
    materials,
    marks,
    keywords,
    summary: (attrs.summary || '').trim().slice(0, 400),
    source: attrs.source,
    ...(attrs.detectedLanguage ? { detectedLanguage: attrs.detectedLanguage } : {}),
    analyzedAt: (attrs.analyzedAt || new Date().toISOString()).slice(0, 40),
  };
}

/**
 * Computes great-circle Haversine distance in kilometers between two lat/lng coordinates.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(earthRadiusKm * c * 100) / 100;
}

/**
 * Computes Jaccard similarity in [0, 1], or -1 when both token arrays are empty.
 */
export function jaccard(a: string[], b: string[]): number {
  const setA = new Set(a.filter(Boolean));
  const setB = new Set(b.filter(Boolean));
  if (setA.size === 0 && setB.size === 0) return -1;
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Computes cosine similarity between two numeric vectors in [-1, 1].
 * Returns 0 for empty, mismatched-length, non-finite, or zero-magnitude vectors.
 */
export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length === 0 || vecA.length !== vecB.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = vecA[i];
    const b = vecB[i];
    if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) {
      return 0;
    }
    dot += a * b;
    magA += a * a;
    magB += b * b;
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  if (denom === 0) return 0;
  return Math.max(-1, Math.min(1, dot / denom));
}

/**
 * Computes term-frequency cosine similarity in [0, 1] between two token lists.
 */
export function tokenCosineSimilarity(tokensA: string[], tokensB: string[]): number {
  const cleanedA = tokensA.map((t) => normalizeToken(t)).filter(Boolean);
  const cleanedB = tokensB.map((t) => normalizeToken(t)).filter(Boolean);
  if (cleanedA.length === 0 || cleanedB.length === 0) return 0;

  const vocab = Array.from(new Set([...cleanedA, ...cleanedB]));
  const freqA = new Map<string, number>();
  const freqB = new Map<string, number>();
  for (const token of cleanedA) freqA.set(token, (freqA.get(token) ?? 0) + 1);
  for (const token of cleanedB) freqB.set(token, (freqB.get(token) ?? 0) + 1);

  const vecA = vocab.map((w) => freqA.get(w) ?? 0);
  const vecB = vocab.map((w) => freqB.get(w) ?? 0);
  return cosineSimilarity(vecA, vecB);
}

/**
 * Extracts significant lowercase words (length >= 3, excluding stop words) from text.
 */
export function extractWords(text: string): string[] {
  return normalizeToken(text)
    .split(' ')
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

/**
 * Scores geographic proximity between lost and found reports using coordinates or area overlap.
 */
export function computeDistanceScore(
  lost: ItemRecord,
  found: ItemRecord,
  radiusKm: number = DEFAULT_RADIUS_KM
): { score: number; distanceKm: number | null; compatibility: string } {
  const hasCoords =
    Number.isFinite(lost.approxLat) &&
    Number.isFinite(lost.approxLng) &&
    Number.isFinite(found.approxLat) &&
    Number.isFinite(found.approxLng) &&
    !(lost.approxLat === 0 && lost.approxLng === 0) &&
    !(found.approxLat === 0 && found.approxLng === 0);

  if (!hasCoords) {
    const areaOverlap = jaccard(extractWords(lost.locationArea), extractWords(found.locationArea));
    if (areaOverlap > 0.3) {
      return {
        score: 75,
        distanceKm: null,
        compatibility: `Approximate area text matches ("${lost.locationArea}" vs "${found.locationArea}"); exact GPS coordinates unavailable.`,
      };
    }
    return {
      score: 50,
      distanceKm: null,
      compatibility:
        'Coordinates unavailable on one or both reports; distance could not be verified.',
    };
  }

  const dist = haversineKm(lost.approxLat, lost.approxLng, found.approxLat, found.approxLng);
  if (dist <= 1.5) {
    return {
      score: 100,
      distanceKm: dist,
      compatibility: `Very close (~${dist} km apart between ${lost.locationArea} and ${found.locationArea}).`,
    };
  }
  if (dist <= radiusKm) {
    const ratio = 1 - dist / radiusKm;
    return {
      score: Math.max(25, Math.round(25 + ratio * 75)),
      distanceKm: dist,
      compatibility: `Within ${radiusKm} km search radius (~${dist} km between ${lost.locationArea} and ${found.locationArea}).`,
    };
  }
  return {
    score: 10,
    distanceKm: dist,
    compatibility: `Outside standard ${radiusKm} km radius (~${dist} km apart).`,
  };
}

/**
 * Scores chronological compatibility between lost and found ISO timestamps.
 */
export function computeTimeScore(
  lostTimeIso: string,
  foundTimeIso: string,
  windowDays: number = DEFAULT_TIME_WINDOW_DAYS
): { score: number; deltaHours: number | null; compatibility: string } {
  const lostMs = Date.parse(lostTimeIso);
  const foundMs = Date.parse(foundTimeIso);

  if (Number.isNaN(lostMs) || Number.isNaN(foundMs)) {
    return {
      score: 50,
      deltaHours: null,
      compatibility: 'Timestamp missing or invalid on one of the reports.',
    };
  }

  const deltaHours = Math.round(((foundMs - lostMs) / (1000 * 60 * 60)) * 10) / 10;

  // Found BEFORE lost by more than 2 hours is a chronological conflict (2h grace for clock skew)
  if (deltaHours < -2) {
    const absHours = Math.abs(deltaHours);
    return {
      score: absHours > 48 ? 5 : 20,
      deltaHours,
      compatibility: `Chronological conflict: item was reported found ${absHours} hours before it was reported lost.`,
    };
  }

  const positiveHours = Math.max(0, deltaHours);
  const maxHours = windowDays * 24;
  if (positiveHours <= 24) {
    return {
      score: 100,
      deltaHours,
      compatibility: `Strong timeline fit: found within ${positiveHours <= 1 ? '1 hour' : `${positiveHours} hours`} of being lost.`,
    };
  }
  if (positiveHours <= maxHours) {
    const days = Math.round((positiveHours / 24) * 10) / 10;
    const score = Math.max(30, Math.round(100 - (positiveHours / maxHours) * 70));
    return {
      score,
      deltaHours,
      compatibility: `Compatible timeline: found ${days} days after last-seen time.`,
    };
  }
  const days = Math.round(positiveHours / 24);
  return {
    score: 15,
    deltaHours,
    compatibility: `Extended gap: found ${days} days after last-seen time (beyond ${windowDays}-day window).`,
  };
}
