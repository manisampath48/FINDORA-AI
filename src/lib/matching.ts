import type {
  ExtractedAttributes,
  ItemCategory,
  ItemRecord,
  MatchBreakdown,
  MatchEvidence,
  MatchWeights,
  RecoveryHub,
} from '../types/findora';

export const DEFAULT_MATCH_WEIGHTS: MatchWeights = {
  similarity: 0.4,
  reasoning: 0.3,
  distance: 0.15,
  time: 0.15,
};

export const CANDIDATE_LIMIT = 20;
export const DEFAULT_RADIUS_KM = 25;
export const DEFAULT_TIME_WINDOW_DAYS = 30;
export const MATCH_SCORE_THRESHOLD = 35;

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

export function normalizeColor(color: string): string {
  const cleaned = color.toLowerCase().trim().replace(/[^a-z\s]/g, '');
  if (!cleaned) return '';
  for (const [synonym, canonical] of Object.entries(COLOR_SYNONYMS)) {
    if (cleaned.includes(synonym)) return canonical;
  }
  return cleaned;
}

export function normalizeToken(value: string): string {
  return value.toLowerCase().trim().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, ' ');
}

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
 * Great-circle Haversine distance in kilometers between two lat/lng coordinates.
 */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

function jaccard(a: string[], b: string[]): number {
  const setA = new Set(a.filter(Boolean));
  const setB = new Set(b.filter(Boolean));
  if (setA.size === 0 && setB.size === 0) return -1; // Missing on both sides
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
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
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

export function extractWords(text: string): string[] {
  const stopWords = new Set([
    'the', 'and', 'with', 'that', 'this', 'from', 'near', 'lost', 'found', 'item', 'have', 'been', 'was', 'were',
  ]);
  return normalizeToken(text)
    .split(' ')
    .filter((w) => w.length >= 3 && !stopWords.has(w));
}

export function computeAttributeSimilarity(lost: ItemRecord, found: ItemRecord): number {
  const la = normalizeAttributes(lost.extractedAttributes);
  const fa = normalizeAttributes(found.extractedAttributes);

  let weightedSum = 0;
  let totalWeight = 0;

  // Category alignment (weight 0.25)
  totalWeight += 0.25;
  weightedSum += (lost.category === found.category ? 1 : 0.15) * 0.25;

  // Color alignment (weight 0.2)
  const colorSim = jaccard(la.colors, fa.colors);
  if (colorSim >= 0) {
    totalWeight += 0.2;
    weightedSum += colorSim * 0.2;
  }

  // Brand alignment (weight 0.2)
  if (la.brand !== 'unknown' && fa.brand !== 'unknown') {
    totalWeight += 0.2;
    const brandMatch =
      la.brand === fa.brand || la.brand.includes(fa.brand) || fa.brand.includes(la.brand)
        ? 1
        : 0;
    weightedSum += brandMatch * 0.2;
  }

  // Marks & shape (weight 0.15)
  const markTokensA = [...la.marks, ...extractWords(lost.distinctiveTraits)];
  const markTokensB = [...fa.marks, ...extractWords(found.distinctiveTraits)];
  const marksSim = jaccard(markTokensA, markTokensB);
  if (marksSim >= 0) {
    totalWeight += 0.15;
    weightedSum += marksSim * 0.15;
  }

  // Keywords + text overlap (weight 0.2)
  const kwA = [...la.keywords, ...extractWords(`${lost.title} ${lost.description}`)];
  const kwB = [...fa.keywords, ...extractWords(`${found.title} ${found.description}`)];
  const kwSim = jaccard(kwA, kwB);
  if (kwSim >= 0) {
    totalWeight += 0.2;
    weightedSum += kwSim * 0.2;
  }

  if (totalWeight === 0) return 50;
  return Math.round((weightedSum / totalWeight) * 100);
}

export function computeDistanceScore(
  lost: ItemRecord,
  found: ItemRecord,
  radiusKm = DEFAULT_RADIUS_KM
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
      compatibility: 'Coordinates unavailable on one or both reports; distance could not be verified.',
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

export function computeTimeScore(
  lostTimeIso: string,
  foundTimeIso: string,
  windowDays = DEFAULT_TIME_WINDOW_DAYS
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

  // Found BEFORE lost by more than 2 hours is a chronological conflict (small 2h grace for user clock inaccuracy)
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

export function filterCandidates(
  source: ItemRecord,
  pool: ItemRecord[],
  options: { radiusKm?: number; timeWindowDays?: number; maxCandidates?: number } = {}
): ItemRecord[] {
  const radiusKm = options.radiusKm ?? DEFAULT_RADIUS_KM;
  const timeWindowDays = options.timeWindowDays ?? DEFAULT_TIME_WINDOW_DAYS;
  const maxCandidates = options.maxCandidates ?? CANDIDATE_LIMIT;
  const targetType = source.type === 'lost' ? 'found' : 'lost';

  const scored = pool
    .filter((item) => {
      if (item.id === source.id) return false;
      if (item.type !== targetType) return false;
      if (item.reporterId === source.reporterId) return false;
      if (item.status === 'recovered' || item.status === 'closed') return false;

      // Category filter: exact category or 'other' fallback
      if (item.category !== source.category && item.category !== 'other' && source.category !== 'other') {
        return false;
      }

      // Distance radius check (only filter out if both have valid non-zero coords and exceed 2x radius)
      const lost = source.type === 'lost' ? source : item;
      const found = source.type === 'found' ? source : item;
      const distResult = computeDistanceScore(lost, found, radiusKm);
      if (distResult.distanceKm !== null && distResult.distanceKm > radiusKm * 2) {
        return false;
      }

      // Time window check (exclude extreme >2x window or found >7 days before lost)
      const timeResult = computeTimeScore(lost.eventTime, found.eventTime, timeWindowDays);
      if (timeResult.deltaHours !== null) {
        if (timeResult.deltaHours < -168 || timeResult.deltaHours > timeWindowDays * 24 * 2) {
          return false;
        }
      }
      return true;
    })
    .map((candidate) => {
      const lost = source.type === 'lost' ? source : candidate;
      const found = source.type === 'found' ? source : candidate;
      const quickScore = computeAttributeSimilarity(lost, found);
      return { candidate, quickScore };
    })
    .sort((a, b) => b.quickScore - a.quickScore)
    .slice(0, maxCandidates)
    .map((entry) => entry.candidate);

  return scored;
}

/**
 * Builds grounded, non-hallucinated match evidence directly from extracted item fields
 * combined with optional server-side Gemini reasoning score and summary.
 */
export function buildGroundedMatchScore(
  lost: ItemRecord,
  found: ItemRecord,
  options: {
    geminiReasoningScore?: number | null;
    geminiExplanation?: string | null;
    weights?: Partial<MatchWeights>;
    radiusKm?: number;
    timeWindowDays?: number;
  } = {}
): {
  score: number;
  breakdown: MatchBreakdown;
  weights: MatchWeights;
  evidence: MatchEvidence;
} {
  const weights: MatchWeights = {
    ...DEFAULT_MATCH_WEIGHTS,
    ...options.weights,
  };
  const weightSum = weights.similarity + weights.reasoning + weights.distance + weights.time;
  const normalizedWeights: MatchWeights =
    weightSum > 0
      ? {
          similarity: weights.similarity / weightSum,
          reasoning: weights.reasoning / weightSum,
          distance: weights.distance / weightSum,
          time: weights.time / weightSum,
        }
      : DEFAULT_MATCH_WEIGHTS;

  const la = normalizeAttributes(lost.extractedAttributes);
  const fa = normalizeAttributes(found.extractedAttributes);

  const similarityScore = computeAttributeSimilarity(lost, found);
  const distEval = computeDistanceScore(lost, found, options.radiusKm);
  const timeEval = computeTimeScore(lost.eventTime, found.eventTime, options.timeWindowDays);

  // If Gemini reasoning score is not supplied, gracefully redistribute reasoning weight
  const hasGeminiScore =
    typeof options.geminiReasoningScore === 'number' &&
    Number.isFinite(options.geminiReasoningScore);
  const reasoningScore = hasGeminiScore
    ? Math.max(0, Math.min(100, Math.round(options.geminiReasoningScore!)))
    : similarityScore;

  const totalScore = Math.round(
    similarityScore * normalizedWeights.similarity +
      reasoningScore * normalizedWeights.reasoning +
      distEval.score * normalizedWeights.distance +
      timeEval.score * normalizedWeights.time
  );

  const supporting: string[] = [];
  const conflicting: string[] = [];
  const missing: string[] = [];

  // Category evidence
  if (lost.category === found.category) {
    supporting.push(`Category matches: both classified as ${lost.category.replace('_', ' ')}.`);
  } else {
    conflicting.push(
      `Category differs: lost report is ${lost.category.replace('_', ' ')} while found report is ${found.category.replace('_', ' ')}.`
    );
  }

  // Color evidence
  if (la.colors.length === 0 || fa.colors.length === 0) {
    missing.push(
      `Color data incomplete (lost: ${la.colors.join(', ') || 'not specified'}; found: ${fa.colors.join(', ') || 'not specified'}).`
    );
  } else {
    const sharedColors = la.colors.filter((c) => fa.colors.includes(c));
    if (sharedColors.length > 0) {
      supporting.push(`Shared color attributes: ${sharedColors.join(', ')}.`);
    } else {
      conflicting.push(
        `Color mismatch: lost lists ${la.colors.join(', ')} whereas found lists ${fa.colors.join(', ')}.`
      );
    }
  }

  // Brand evidence
  if (la.brand === 'unknown' || fa.brand === 'unknown') {
    missing.push(
      `Brand missing on at least one report (lost: ${la.brand}; found: ${fa.brand}).`
    );
  } else if (la.brand === fa.brand || la.brand.includes(fa.brand) || fa.brand.includes(la.brand)) {
    supporting.push(`Brand matches: "${la.brand}".`);
  } else {
    conflicting.push(`Brand conflict: lost specifies "${la.brand}" vs found "${fa.brand}".`);
  }

  // Distinctive marks & traits evidence
  const lostMarks = [...la.marks, ...extractWords(lost.distinctiveTraits)];
  const foundMarks = [...fa.marks, ...extractWords(found.distinctiveTraits)];
  if (lostMarks.length === 0 || foundMarks.length === 0) {
    missing.push('Distinctive markings are missing on one or both reports.');
  } else {
    const sharedMarks = Array.from(new Set(lostMarks.filter((m) => foundMarks.includes(m)))).slice(0, 5);
    if (sharedMarks.length > 0) {
      supporting.push(`Shared physical traits or markings: ${sharedMarks.join(', ')}.`);
    }
  }

  // Photo availability transparency
  const lostHasPhoto = Boolean(lost.hasPhoto || lost.mediaId);
  const foundHasPhoto = Boolean(found.hasPhoto || found.mediaId);
  if (!lostHasPhoto && !foundHasPhoto) {
    missing.push('Neither report includes a photo; match relies on text-only attribute extraction.');
  } else if (!lostHasPhoto || !foundHasPhoto) {
    missing.push('Only one report includes a photo; visual cross-check is partial.');
  }

  // Location & time conflicts/support
  if (distEval.score >= 70) {
    supporting.push(distEval.compatibility);
  } else if (distEval.score <= 25) {
    conflicting.push(distEval.compatibility);
  } else {
    missing.push(distEval.compatibility);
  }

  if (timeEval.score >= 70) {
    supporting.push(timeEval.compatibility);
  } else if (timeEval.score <= 25) {
    conflicting.push(timeEval.compatibility);
  } else {
    missing.push(timeEval.compatibility);
  }

  if (found.hasPrivateClue) {
    supporting.push('Finder recorded a protected private detail available for blind ownership verification.');
  } else {
    missing.push('Finder did not enter a hidden clue; verification will rely on non-public item specifics.');
  }

  const nextAction =
    conflicting.length >= 2 || totalScore < 55
      ? 'Run Investigation Agent for human review before initiating an ownership claim.'
      : 'Run Investigation Agent and proceed to 3-question ownership verification (AI score is not proof of ownership).';

  const explanation =
    options.geminiExplanation?.trim() ||
    `Scored ${totalScore}/100 based on ${supporting.length} supporting signal(s) and ${conflicting.length} conflict(s); ownership still requires human-reviewed verification.`;

  return {
    score: totalScore,
    breakdown: {
      similarity: similarityScore,
      reasoning: reasoningScore,
      distance: distEval.score,
      time: timeEval.score,
    },
    weights: normalizedWeights,
    evidence: {
      supporting,
      conflicting,
      missing,
      explanation,
      locationCompatibility: distEval.compatibility,
      timeCompatibility: timeEval.compatibility,
      nextAction,
    },
  };
}

export function findNearestHub(
  lat: number,
  lng: number,
  hubs: RecoveryHub[]
): { hub: RecoveryHub; distanceKm: number } | null {
  const activeHubs = hubs.filter((h) => h.active);
  if (activeHubs.length === 0) return null;

  let best: { hub: RecoveryHub; distanceKm: number } | null = null;
  for (const hub of activeHubs) {
    const distanceKm = haversineKm(lat, lng, hub.lat, hub.lng);
    if (!best || distanceKm < best.distanceKm) {
      best = { hub, distanceKm };
    }
  }
  return best;
}

export function categoryLabel(category: ItemCategory): string {
  const labels: Record<ItemCategory, string> = {
    electronics: 'Electronics & Devices',
    wallets_ids: 'Wallets, Cards & IDs',
    keys: 'Keys & Access Fobs',
    bags: 'Bags, Backpacks & Luggage',
    jewelry_watches: 'Watches & Jewelry',
    clothing: 'Clothing & Eyewear',
    documents: 'Documents & Books',
    other: 'Other Personal Items',
  };
  return labels[category] ?? 'Other Personal Items';
}
