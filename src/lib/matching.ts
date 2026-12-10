import type {
  ExtractedAttributes,
  ItemCategory,
  ItemRecord,
  MatchBreakdown,
  MatchEvidence,
  MatchWeights,
  RecoveryHub,
} from '../types/findora';
import {
  CANDIDATE_LIMIT,
  DEFAULT_MATCH_WEIGHTS,
  DEFAULT_RADIUS_KM,
  DEFAULT_TIME_WINDOW_DAYS,
  MATCH_SCORE_THRESHOLD,
  computeDistanceScore,
  computeTimeScore,
  cosineSimilarity,
  extractWords,
  haversineKm,
  jaccard,
  normalizeAttributes,
  normalizeColor,
  normalizeToken,
  tokenCosineSimilarity,
} from './matchingPrimitives.ts';

export {
  CANDIDATE_LIMIT,
  DEFAULT_MATCH_WEIGHTS,
  DEFAULT_RADIUS_KM,
  DEFAULT_TIME_WINDOW_DAYS,
  MATCH_SCORE_THRESHOLD,
  computeDistanceScore,
  computeTimeScore,
  cosineSimilarity,
  extractWords,
  haversineKm,
  normalizeAttributes,
  normalizeColor,
  normalizeToken,
  tokenCosineSimilarity,
};

/**
 * Computes a weighted 0–100 attribute similarity score between a lost and found item.
 */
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
      la.brand === fa.brand || la.brand.includes(fa.brand) || fa.brand.includes(la.brand) ? 1 : 0;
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

/**
 * Filters and pre-ranks opposite-type candidate reports by category, distance, and timeline.
 */
export function filterCandidates(
  source: ItemRecord,
  pool: ItemRecord[],
  options: { radiusKm?: number; timeWindowDays?: number; maxCandidates?: number } = {}
): ItemRecord[] {
  const radiusKm = options.radiusKm ?? DEFAULT_RADIUS_KM;
  const timeWindowDays = options.timeWindowDays ?? DEFAULT_TIME_WINDOW_DAYS;
  const maxCandidates = options.maxCandidates ?? CANDIDATE_LIMIT;
  const targetType = source.type === 'lost' ? 'found' : 'lost';

  return pool
    .filter((item) => {
      if (item.id === source.id) return false;
      if (item.type !== targetType) return false;
      if (item.reporterId === source.reporterId) return false;
      if (item.status === 'recovered' || item.status === 'closed') return false;

      if (
        item.category !== source.category &&
        item.category !== 'other' &&
        source.category !== 'other'
      ) {
        return false;
      }

      const lost = source.type === 'lost' ? source : item;
      const found = source.type === 'found' ? source : item;
      const distResult = computeDistanceScore(lost, found, radiusKm);
      if (distResult.distanceKm !== null && distResult.distanceKm > radiusKm * 2) {
        return false;
      }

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
      return { candidate, quickScore: computeAttributeSimilarity(lost, found) };
    })
    .sort((a, b) => b.quickScore - a.quickScore)
    .slice(0, maxCandidates)
    .map((entry) => entry.candidate);
}

interface EvidenceCollections {
  supporting: string[];
  conflicting: string[];
  missing: string[];
}

function collectAttributeEvidence(
  lost: ItemRecord,
  found: ItemRecord,
  la: ExtractedAttributes,
  fa: ExtractedAttributes,
  collections: EvidenceCollections
): void {
  if (lost.category === found.category) {
    collections.supporting.push(
      `Category matches: both classified as ${lost.category.replace('_', ' ')}.`
    );
  } else {
    collections.conflicting.push(
      `Category differs: lost report is ${lost.category.replace('_', ' ')} while found report is ${found.category.replace('_', ' ')}.`
    );
  }

  if (la.colors.length === 0 || fa.colors.length === 0) {
    collections.missing.push(
      `Color data incomplete (lost: ${la.colors.join(', ') || 'not specified'}; found: ${fa.colors.join(', ') || 'not specified'}).`
    );
  } else {
    const sharedColors = la.colors.filter((c) => fa.colors.includes(c));
    if (sharedColors.length > 0) {
      collections.supporting.push(`Shared color attributes: ${sharedColors.join(', ')}.`);
    } else {
      collections.conflicting.push(
        `Color mismatch: lost lists ${la.colors.join(', ')} whereas found lists ${fa.colors.join(', ')}.`
      );
    }
  }

  if (la.brand === 'unknown' || fa.brand === 'unknown') {
    collections.missing.push(
      `Brand missing on at least one report (lost: ${la.brand}; found: ${fa.brand}).`
    );
  } else if (la.brand === fa.brand || la.brand.includes(fa.brand) || fa.brand.includes(la.brand)) {
    collections.supporting.push(`Brand matches: "${la.brand}".`);
  } else {
    collections.conflicting.push(
      `Brand conflict: lost specifies "${la.brand}" vs found "${fa.brand}".`
    );
  }

  const lostMarks = [...la.marks, ...extractWords(lost.distinctiveTraits)];
  const foundMarks = [...fa.marks, ...extractWords(found.distinctiveTraits)];
  if (lostMarks.length === 0 || foundMarks.length === 0) {
    collections.missing.push('Distinctive markings are missing on one or both reports.');
  } else {
    const sharedMarks = Array.from(new Set(lostMarks.filter((m) => foundMarks.includes(m)))).slice(
      0,
      5
    );
    if (sharedMarks.length > 0) {
      collections.supporting.push(`Shared physical traits or markings: ${sharedMarks.join(', ')}.`);
    }
  }
}

function classifySignal(
  score: number,
  compatibility: string,
  collections: EvidenceCollections
): void {
  if (score >= 70) {
    collections.supporting.push(compatibility);
  } else if (score <= 25) {
    collections.conflicting.push(compatibility);
  } else {
    collections.missing.push(compatibility);
  }
}

function normalizeWeights(overrides?: Partial<MatchWeights>): MatchWeights {
  const weights: MatchWeights = { ...DEFAULT_MATCH_WEIGHTS, ...overrides };
  const weightSum = weights.similarity + weights.reasoning + weights.distance + weights.time;
  if (weightSum <= 0) return DEFAULT_MATCH_WEIGHTS;
  return {
    similarity: weights.similarity / weightSum,
    reasoning: weights.reasoning / weightSum,
    distance: weights.distance / weightSum,
    time: weights.time / weightSum,
  };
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
  const normalizedWeights = normalizeWeights(options.weights);
  const la = normalizeAttributes(lost.extractedAttributes);
  const fa = normalizeAttributes(found.extractedAttributes);

  const similarityScore = computeAttributeSimilarity(lost, found);
  const distEval = computeDistanceScore(lost, found, options.radiusKm);
  const timeEval = computeTimeScore(lost.eventTime, found.eventTime, options.timeWindowDays);

  const rawGeminiScore = options.geminiReasoningScore;
  const reasoningScore =
    typeof rawGeminiScore === 'number' && Number.isFinite(rawGeminiScore)
      ? Math.max(0, Math.min(100, Math.round(rawGeminiScore)))
      : similarityScore;

  const totalScore = Math.round(
    similarityScore * normalizedWeights.similarity +
      reasoningScore * normalizedWeights.reasoning +
      distEval.score * normalizedWeights.distance +
      timeEval.score * normalizedWeights.time
  );

  const collections: EvidenceCollections = { supporting: [], conflicting: [], missing: [] };
  collectAttributeEvidence(lost, found, la, fa, collections);

  const lostHasPhoto = Boolean(lost.hasPhoto || lost.mediaId);
  const foundHasPhoto = Boolean(found.hasPhoto || found.mediaId);
  if (!lostHasPhoto && !foundHasPhoto) {
    collections.missing.push(
      'Neither report includes a photo; match relies on text-only attribute extraction.'
    );
  } else if (!lostHasPhoto || !foundHasPhoto) {
    collections.missing.push('Only one report includes a photo; visual cross-check is partial.');
  }

  classifySignal(distEval.score, distEval.compatibility, collections);
  classifySignal(timeEval.score, timeEval.compatibility, collections);

  if (found.hasPrivateClue) {
    collections.supporting.push(
      'Finder recorded a protected private detail available for blind ownership verification.'
    );
  } else {
    collections.missing.push(
      'Finder did not enter a hidden clue; verification will rely on non-public item specifics.'
    );
  }

  const nextAction =
    collections.conflicting.length >= 2 || totalScore < 55
      ? 'Run Investigation Agent for human review before initiating an ownership claim.'
      : 'Run Investigation Agent and proceed to 3-question ownership verification (AI score is not proof of ownership).';

  const explanation =
    options.geminiExplanation?.trim() ||
    `Scored ${totalScore}/100 based on ${collections.supporting.length} supporting signal(s) and ${collections.conflicting.length} conflict(s); ownership still requires human-reviewed verification.`;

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
      supporting: collections.supporting,
      conflicting: collections.conflicting,
      missing: collections.missing,
      explanation,
      locationCompatibility: distEval.compatibility,
      timeCompatibility: timeEval.compatibility,
      nextAction,
    },
  };
}

/**
 * Finds the nearest active Recovery Hub to a given latitude and longitude.
 */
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

const CATEGORY_LABELS: Record<ItemCategory, string> = {
  electronics: 'Electronics & Devices',
  wallets_ids: 'Wallets, Cards & IDs',
  keys: 'Keys & Access Fobs',
  bags: 'Bags, Backpacks & Luggage',
  jewelry_watches: 'Watches & Jewelry',
  clothing: 'Clothing & Eyewear',
  documents: 'Documents & Books',
  other: 'Other Personal Items',
};

/**
 * Maps an item category identifier to its human-readable display label.
 */
export function categoryLabel(category: ItemCategory): string {
  return CATEGORY_LABELS[category] ?? 'Other Personal Items';
}
