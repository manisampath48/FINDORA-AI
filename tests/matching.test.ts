import { describe, expect, it } from 'vitest';
import {
  buildGroundedMatchScore,
  categoryLabel,
  computeAttributeSimilarity,
  computeDistanceScore,
  computeTimeScore,
  cosineSimilarity,
  DEFAULT_MATCH_WEIGHTS,
  filterCandidates,
  findNearestHub,
  haversineKm,
  MATCH_SCORE_THRESHOLD,
  normalizeAttributes,
  normalizeColor,
  tokenCosineSimilarity,
} from '../src/lib/matching';
import type { ItemRecord, RecoveryHub } from '../src/types/findora';

function makeItem(overrides: Partial<ItemRecord> = {}): ItemRecord {
  return {
    id: 'itm_default',
    type: 'lost',
    reporterId: 'user_a',
    reporterName: 'Alice',
    title: 'Obsidian Sony Wireless Earbuds',
    category: 'electronics',
    description: 'Matte black wireless earbuds charging case with light hinge scuff.',
    eventTime: '2026-12-08T10:00:00.000Z',
    locationArea: 'Central Transit Station',
    approxLat: 37.77,
    approxLng: -122.42,
    distinctiveTraits: 'Light hinge scuff',
    extractedAttributes: {
      category: 'electronics',
      colors: ['obsidian'],
      brand: 'Sony',
      shape: 'oval case',
      materials: ['matte plastic'],
      marks: ['hinge scuff'],
      keywords: ['earbuds', 'charging case'],
      summary: 'Black Sony earbuds case',
      source: 'text-only',
      analyzedAt: '2026-12-08T10:05:00.000Z',
    },
    hasPrivateClue: true,
    status: 'open',
    createdAt: '2026-12-08T10:05:00.000Z',
    updatedAt: '2026-12-08T10:05:00.000Z',
    ...overrides,
  };
}

describe('Matching Engine, Evidence Builder & Scoring Helpers', () => {
  describe('Color & attribute normalization', () => {
    it('normalizes color synonyms and ignores non-alpha characters', () => {
      expect(normalizeColor('Obsidian')).toBe('black');
      expect(normalizeColor('Charcoal')).toBe('black');
      expect(normalizeColor('Crimson Red')).toBe('red');
      expect(normalizeColor('  Titanium  ')).toBe('silver');
      expect(normalizeColor('12345!!!')).toBe('');
    });

    it('normalizes attributes defensively with defaults and length caps', () => {
      const normalized = normalizeAttributes({
        category: 'electronics',
        colors: ['Obsidian', 'CHARCOAL', ''],
        brand: '   ',
        shape: '!!!',
        materials: ['Plastic', 'plastic'],
        marks: ['Scratched Lid'],
        keywords: ['Earbuds', 'EARBUDS'],
        summary: '  Compact case  ',
        source: 'text-only',
        analyzedAt: '2026-12-08T10:05:00.000Z',
      });
      expect(normalized.colors).toEqual(['black']);
      expect(normalized.brand).toBe('unknown');
      expect(normalized.shape).toBe('unspecified');
      expect(normalized.materials).toEqual(['plastic']);
      expect(normalized.keywords).toEqual(['earbuds']);
    });
  });

  describe('Matching score function (weights, threshold, missing data, edge cases) & evidence builder', () => {
    it('scores matching lost & found items above MATCH_SCORE_THRESHOLD with grounded evidence', () => {
      const lost = makeItem({ id: 'itm_l1', type: 'lost', reporterId: 'user_lost' });
      const found = makeItem({
        id: 'itm_f1',
        type: 'found',
        reporterId: 'user_found',
        title: 'Black Sony Earbuds Charging Case',
        eventTime: '2026-12-08T14:30:00.000Z',
        extractedAttributes: {
          ...lost.extractedAttributes,
          colors: ['black'],
          brand: 'sony',
        },
      });

      const result = buildGroundedMatchScore(lost, found, { geminiReasoningScore: 88 });
      expect(result.score).toBeGreaterThanOrEqual(MATCH_SCORE_THRESHOLD);
      expect(result.score).toBeGreaterThanOrEqual(80);
      expect(
        result.evidence.supporting.some((s) => s.includes('Shared color attributes: black'))
      ).toBe(true);
      expect(result.evidence.supporting.some((s) => s.includes('Brand matches'))).toBe(true);
      expect(result.evidence.supporting.some((s) => s.includes('protected private detail'))).toBe(
        true
      );
      expect(result.evidence.missing.some((m) => m.includes('text-only'))).toBe(true);
      expect(result.evidence.conflicting).toHaveLength(0);
    });

    it('normalizes custom weights and falls back to DEFAULT_MATCH_WEIGHTS when weights sum to zero', () => {
      const lost = makeItem({ id: 'itm_l_w', type: 'lost', reporterId: 'u1' });
      const found = makeItem({
        id: 'itm_f_w',
        type: 'found',
        reporterId: 'u2',
        approxLat: 37.98, // ~23 km away -> lower distance score
        approxLng: -122.42,
        eventTime: '2026-12-08T11:00:00.000Z',
      });

      const distanceHeavy = buildGroundedMatchScore(lost, found, {
        geminiReasoningScore: 95,
        weights: { similarity: 0.1, reasoning: 0.1, distance: 0.7, time: 0.1 },
      });
      const reasoningHeavy = buildGroundedMatchScore(lost, found, {
        geminiReasoningScore: 95,
        weights: { similarity: 0.1, reasoning: 0.7, distance: 0.1, time: 0.1 },
      });

      expect(reasoningHeavy.score).toBeGreaterThan(distanceHeavy.score);

      const zeroWeights = buildGroundedMatchScore(lost, found, {
        geminiReasoningScore: 80,
        weights: { similarity: 0, reasoning: 0, distance: 0, time: 0 },
      });
      expect(zeroWeights.weights).toEqual(DEFAULT_MATCH_WEIGHTS);
    });

    it('handles missing Gemini reasoning, missing brand/color/marks/coords/timestamps, and single-photo transparency', () => {
      const lost = makeItem({
        id: 'itm_l_miss',
        type: 'lost',
        reporterId: 'u1',
        hasPhoto: true,
        approxLat: 0,
        approxLng: 0,
        eventTime: 'not-a-date',
        distinctiveTraits: '',
        extractedAttributes: {
          category: 'electronics',
          colors: [],
          brand: 'unknown',
          shape: 'unspecified',
          materials: [],
          marks: [],
          keywords: [],
          summary: '',
          source: 'multimodal',
          analyzedAt: '2026-12-08T10:00:00.000Z',
        },
      });
      const found = makeItem({
        id: 'itm_f_miss',
        type: 'found',
        reporterId: 'u2',
        hasPhoto: false,
        hasPrivateClue: false,
        approxLat: 0,
        approxLng: 0,
        locationArea: 'Unknown Plaza',
        eventTime: '',
        distinctiveTraits: '',
        extractedAttributes: {
          category: 'electronics',
          colors: [],
          brand: 'unknown',
          shape: 'unspecified',
          materials: [],
          marks: [],
          keywords: [],
          summary: '',
          source: 'text-only',
          analyzedAt: '2026-12-08T10:00:00.000Z',
        },
      });

      const result = buildGroundedMatchScore(lost, found, { geminiReasoningScore: null });
      // When Gemini score is null, reasoning falls back to attribute similarity
      expect(result.breakdown.reasoning).toBe(result.breakdown.similarity);
      expect(result.evidence.missing.some((m) => m.includes('Color data incomplete'))).toBe(true);
      expect(result.evidence.missing.some((m) => m.includes('Brand missing'))).toBe(true);
      expect(
        result.evidence.missing.some((m) => m.includes('Distinctive markings are missing'))
      ).toBe(true);
      expect(
        result.evidence.missing.some((m) => m.includes('Only one report includes a photo'))
      ).toBe(true);
      expect(
        result.evidence.missing.some((m) => m.includes('Finder did not enter a hidden clue'))
      ).toBe(true);
    });

    it('flags category, color, brand, distance, and chronological conflicts and falls below threshold on incompatible items', () => {
      const lost = makeItem({
        id: 'itm_l2',
        type: 'lost',
        reporterId: 'user_lost',
        category: 'electronics',
        eventTime: '2026-12-08T18:00:00.000Z',
        approxLat: 37.77,
        approxLng: -122.42,
      });
      const found = makeItem({
        id: 'itm_f2',
        type: 'found',
        reporterId: 'user_found',
        category: 'bags',
        title: 'Red Leather Hiking Backpack',
        description: 'Large red hiking backpack left at airport.',
        distinctiveTraits: 'Broken zipper pull',
        eventTime: '2026-12-05T08:00:00.000Z', // Found 3+ days BEFORE lost
        approxLat: 38.5, // ~80+ km away
        approxLng: -121.5,
        extractedAttributes: {
          category: 'bags',
          colors: ['red'],
          brand: 'Patagonia',
          shape: 'backpack',
          materials: ['nylon'],
          marks: ['broken zipper'],
          keywords: ['backpack', 'hiking'],
          summary: 'Red Patagonia backpack',
          source: 'text-only',
          analyzedAt: '2026-12-05T08:05:00.000Z',
        },
      });

      const result = buildGroundedMatchScore(lost, found, { geminiReasoningScore: 5 });
      expect(result.score).toBeLessThan(MATCH_SCORE_THRESHOLD);
      expect(result.evidence.conflicting.some((c) => c.includes('Category differs'))).toBe(true);
      expect(result.evidence.conflicting.some((c) => c.includes('Color mismatch'))).toBe(true);
      expect(result.evidence.conflicting.some((c) => c.includes('Brand conflict'))).toBe(true);
      expect(result.evidence.conflicting.some((c) => c.includes('Chronological conflict'))).toBe(
        true
      );
      expect(result.evidence.conflicting.some((c) => c.includes('Outside standard'))).toBe(true);
      expect(result.evidence.nextAction).toContain('human review');
    });

    it('clamps out-of-range Gemini reasoning scores into [0, 100]', () => {
      const lost = makeItem({ id: 'l_clamp', type: 'lost', reporterId: 'u1' });
      const found = makeItem({ id: 'f_clamp', type: 'found', reporterId: 'u2' });

      expect(
        buildGroundedMatchScore(lost, found, { geminiReasoningScore: 250 }).breakdown.reasoning
      ).toBe(100);
      expect(
        buildGroundedMatchScore(lost, found, { geminiReasoningScore: -40 }).breakdown.reasoning
      ).toBe(0);
    });

    it('filters out same-user, same-type, closed, mismatched-category, out-of-radius, and out-of-window candidates', () => {
      const lost = makeItem({ id: 'itm_src', type: 'lost', reporterId: 'user_1' });
      const pool: ItemRecord[] = [
        makeItem({ id: 'itm_same_user', type: 'found', reporterId: 'user_1' }),
        makeItem({ id: 'itm_same_type', type: 'lost', reporterId: 'user_2' }),
        makeItem({ id: 'itm_closed', type: 'found', reporterId: 'user_3', status: 'closed' }),
        makeItem({ id: 'itm_wrong_cat', type: 'found', reporterId: 'user_4', category: 'keys' }),
        makeItem({ id: 'itm_other_cat', type: 'found', reporterId: 'user_5', category: 'other' }),
        makeItem({
          id: 'itm_too_far',
          type: 'found',
          reporterId: 'user_6',
          approxLat: 39.0,
          approxLng: -120.0,
        }),
        makeItem({
          id: 'itm_way_too_early',
          type: 'found',
          reporterId: 'user_7',
          eventTime: '2026-11-20T10:00:00.000Z',
        }),
        ...Array.from({ length: 25 }, (_, i) =>
          makeItem({
            id: `itm_f_${i}`,
            type: 'found',
            reporterId: `user_${i + 10}`,
            eventTime: '2026-12-08T12:00:00.000Z',
          })
        ),
      ];

      const candidates = filterCandidates(lost, pool, { maxCandidates: 20 });
      expect(candidates).toHaveLength(20);
      expect(candidates.every((c) => c.reporterId !== 'user_1' && c.type === 'found')).toBe(true);
      expect(
        candidates.some(
          (c) => c.id === 'itm_closed' || c.id === 'itm_wrong_cat' || c.id === 'itm_too_far'
        )
      ).toBe(false);
    });
  });

  describe('Distance decay, time proximity, and cosine similarity helpers', () => {
    it('computes Haversine distance and distance decay smoothly across close, mid-radius, far, and missing-coord cases', () => {
      expect(haversineKm(37.7749, -122.4194, 37.7749, -122.4194)).toBe(0);
      // ~111 km per degree of latitude
      const degLatKm = haversineKm(37.0, -122.0, 38.0, -122.0);
      expect(degLatKm).toBeGreaterThan(110);
      expect(degLatKm).toBeLessThan(112);

      const base = makeItem({
        approxLat: 37.77,
        approxLng: -122.42,
        locationArea: 'Central Station',
      });
      const veryClose = makeItem({
        approxLat: 37.775,
        approxLng: -122.42,
        locationArea: 'Central Station',
      });
      const midRange = makeItem({
        approxLat: 37.88,
        approxLng: -122.42,
        locationArea: 'North District',
      });
      const farAway = makeItem({
        approxLat: 38.2,
        approxLng: -122.42,
        locationArea: 'Distant City',
      });

      const closeRes = computeDistanceScore(base, veryClose, 25);
      const midRes = computeDistanceScore(base, midRange, 25);
      const farRes = computeDistanceScore(base, farAway, 25);

      expect(closeRes.score).toBe(100);
      expect(midRes.score).toBeGreaterThan(25);
      expect(midRes.score).toBeLessThan(100);
      expect(farRes.score).toBe(10);

      // Missing coordinates fall back to area text overlap
      const noCoordSameArea = computeDistanceScore(
        makeItem({ approxLat: 0, approxLng: 0, locationArea: 'Central Transit Station' }),
        makeItem({ approxLat: 0, approxLng: 0, locationArea: 'Central Transit Concourse' })
      );
      expect(noCoordSameArea.score).toBe(75);
      expect(noCoordSameArea.distanceKm).toBeNull();

      const noCoordDifferentArea = computeDistanceScore(
        makeItem({ approxLat: Number.NaN, approxLng: Number.NaN, locationArea: 'Airport' }),
        makeItem({ approxLat: 0, approxLng: 0, locationArea: 'Library' })
      );
      expect(noCoordDifferentArea.score).toBe(50);
    });

    it('computes time proximity across within-24h, grace period, mid-window decay, beyond-window, chronological conflict, and invalid dates', () => {
      const t0 = '2026-12-08T10:00:00.000Z';

      // Found 3 hours after lost -> 100
      expect(computeTimeScore(t0, '2026-12-08T13:00:00.000Z').score).toBe(100);
      // 1.5h before lost (within 2h user clock grace window) -> 100
      expect(computeTimeScore(t0, '2026-12-08T08:30:00.000Z').score).toBe(100);
      // 10 days after lost (within 30-day window) -> decays between 30 and 100
      const midTime = computeTimeScore(t0, '2026-12-18T10:00:00.000Z', 30);
      expect(midTime.score).toBeGreaterThan(30);
      expect(midTime.score).toBeLessThan(100);
      // 45 days after lost (beyond 30-day window) -> 15
      expect(computeTimeScore(t0, '2027-01-22T10:00:00.000Z', 30).score).toBe(15);
      // Found 10 hours BEFORE lost -> conflict score 20
      expect(computeTimeScore(t0, '2026-12-08T00:00:00.000Z').score).toBe(20);
      // Found 72 hours BEFORE lost -> severe conflict score 5
      expect(computeTimeScore(t0, '2026-12-05T10:00:00.000Z').score).toBe(5);
      // Invalid timestamp -> neutral 50
      const invalid = computeTimeScore('bad-date', t0);
      expect(invalid.score).toBe(50);
      expect(invalid.deltaHours).toBeNull();
    });

    it('computes numeric and token cosine similarity accurately including edge cases', () => {
      // Identical & positively scaled vectors -> 1
      expect(cosineSimilarity([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 6);
      expect(cosineSimilarity([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 6);
      // Orthogonal vectors -> 0
      expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0, 6);
      // Opposite vectors -> -1
      expect(cosineSimilarity([1, -2], [-1, 2])).toBeCloseTo(-1, 6);
      // Known angle (45 deg) -> cos(45°) = sqrt(2)/2
      expect(cosineSimilarity([1, 0], [1, 1])).toBeCloseTo(Math.SQRT1_2, 6);
      // Edge cases: empty, length mismatch, zero vector, NaN/Infinity
      expect(cosineSimilarity([], [])).toBe(0);
      expect(cosineSimilarity([1, 2], [1])).toBe(0);
      expect(cosineSimilarity([0, 0], [1, 2])).toBe(0);
      expect(cosineSimilarity([Number.NaN, 1], [1, 1])).toBe(0);

      // Token cosine similarity
      expect(
        tokenCosineSimilarity(['Sony', 'Earbuds', 'Black'], ['sony', 'earbuds', 'black'])
      ).toBeCloseTo(1, 6);
      expect(tokenCosineSimilarity(['sony', 'earbuds'], ['bose', 'backpack'])).toBe(0);
      expect(tokenCosineSimilarity(['sony', 'earbuds', 'case'], ['sony', 'case'])).toBeGreaterThan(
        0.7
      );
      expect(tokenCosineSimilarity([], ['sony'])).toBe(0);
    });

    it('computes attribute similarity, category labels, and nearest active Recovery Hub', () => {
      const a = makeItem({ id: 'a' });
      const b = makeItem({ id: 'b', type: 'found', reporterId: 'u2' });
      expect(computeAttributeSimilarity(a, b)).toBeGreaterThanOrEqual(85);
      expect(categoryLabel('wallets_ids')).toBe('Wallets, Cards & IDs');

      const hubs: RecoveryHub[] = [
        {
          id: 'hub_far',
          name: 'Airport Hub',
          address: 'SFO Terminal 2',
          lat: 37.6213,
          lng: -122.379,
          hours: '08:00-20:00',
          contactInstructions: 'Desk B',
          staffEmails: [],
          active: true,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'hub_near',
          name: 'Civic Center Hub',
          address: '100 Larkin St',
          lat: 37.779,
          lng: -122.415,
          hours: '09:00-18:00',
          contactInstructions: 'Desk A',
          staffEmails: [],
          active: true,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'hub_inactive',
          name: 'Closed Hub',
          address: 'Closed',
          lat: 37.7749,
          lng: -122.4194,
          hours: 'Closed',
          contactInstructions: 'None',
          staffEmails: [],
          active: false,
          createdAt: '',
          updatedAt: '',
        },
      ];

      expect(findNearestHub(37.7749, -122.4194, hubs)?.hub.id).toBe('hub_near');
      const inactiveHub = hubs[2];
      expect(inactiveHub).toBeDefined();
      expect(findNearestHub(37.7749, -122.4194, inactiveHub ? [inactiveHub] : [])).toBeNull();
    });
  });
});
