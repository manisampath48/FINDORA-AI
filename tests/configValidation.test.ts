import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidEnvValue, validateAppConfig } from '../src/lib/configValidation';
import { isGeminiConfigured } from '../server/gemini';
import { getMapsMapId, isFcmConfigured, isMapsConfigured } from '../src/lib/firebase';

const ORIGINAL_GEMINI_KEY = process.env.GEMINI_API_KEY;

describe('Config Validation (Missing, Empty & Placeholder Environment Values)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    if (ORIGINAL_GEMINI_KEY === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = ORIGINAL_GEMINI_KEY;
    }
  });

  it('rejects missing, empty, whitespace-only, and too-short values', () => {
    expect(isValidEnvValue(undefined)).toBe(false);
    expect(isValidEnvValue(null)).toBe(false);
    expect(isValidEnvValue('')).toBe(false);
    expect(isValidEnvValue('     ')).toBe(false);
    expect(isValidEnvValue('short', 10)).toBe(false);
    expect(isValidEnvValue('abc', 4)).toBe(false);
  });

  it('rejects common template placeholder values regardless of casing', () => {
    const placeholders = [
      'MY_GEMINI_API_KEY',
      'my_google_maps_api_key',
      'YOUR_FIREBASE_VAPID_KEY',
      'REPLACE_WITH_REAL_KEY',
      'TODO_ADD_SECRET_KEY',
      'PLACEHOLDER_API_KEY_12345',
      'CHANGEME_SECRET_TOKEN',
      'EXAMPLE_KEY_VALUE_123',
      '<insert-your-api-key-here>',
      'undefined',
      'null',
      'XXXXXXXXXXXX',
    ];
    for (const placeholder of placeholders) {
      expect(isValidEnvValue(placeholder, 4), `Expected "${placeholder}" to be rejected`).toBe(
        false
      );
    }
  });

  it('accepts realistic non-placeholder credentials and summarizes missing required/optional vars', () => {
    const emptySummary = validateAppConfig({});
    expect(emptySummary.geminiConfigured).toBe(false);
    expect(emptySummary.mapsConfigured).toBe(false);
    expect(emptySummary.mapsMapIdConfigured).toBe(false);
    expect(emptySummary.fcmConfigured).toBe(false);
    expect(emptySummary.missingRequired).toEqual(['GEMINI_API_KEY']);
    expect(emptySummary.missingOptional).toEqual([
      'VITE_GOOGLE_MAPS_API_KEY',
      'VITE_GOOGLE_MAPS_MAP_ID',
      'VITE_FIREBASE_VAPID_KEY',
    ]);

    const placeholderSummary = validateAppConfig({
      GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
      VITE_GOOGLE_MAPS_API_KEY: 'YOUR_MAPS_API_KEY',
      VITE_GOOGLE_MAPS_MAP_ID: 'TODO_MAP_ID',
      VITE_FIREBASE_VAPID_KEY: 'PLACEHOLDER_VAPID_KEY',
    });
    expect(placeholderSummary.geminiConfigured).toBe(false);
    expect(placeholderSummary.mapsConfigured).toBe(false);
    expect(placeholderSummary.mapsMapIdConfigured).toBe(false);
    expect(placeholderSummary.fcmConfigured).toBe(false);

    const validSummary = validateAppConfig({
      GEMINI_API_KEY: 'AIzaSyValidGeminiKey9876543210',
      VITE_GOOGLE_MAPS_API_KEY: 'AIzaSyValidMapsKey9876543210',
      VITE_GOOGLE_MAPS_MAP_ID: 'b9d4c2f8e1a2',
      VITE_FIREBASE_VAPID_KEY:
        'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    });
    expect(validSummary.geminiConfigured).toBe(true);
    expect(validSummary.mapsConfigured).toBe(true);
    expect(validSummary.mapsMapIdConfigured).toBe(true);
    expect(validSummary.fcmConfigured).toBe(true);
    expect(validSummary.missingRequired).toEqual([]);
    expect(validSummary.missingOptional).toEqual([]);
  });

  it('enforces placeholder rejection in runtime server & client config helpers', () => {
    delete process.env.GEMINI_API_KEY;
    expect(isGeminiConfigured()).toBe(false);

    process.env.GEMINI_API_KEY = 'YOUR_GEMINI_KEY_HERE';
    expect(isGeminiConfigured()).toBe(false);

    process.env.GEMINI_API_KEY = 'AIzaSyValidServerGeminiKey12345';
    expect(isGeminiConfigured()).toBe(true);

    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'REPLACE_ME_MAPS_KEY');
    vi.stubEnv('VITE_GOOGLE_MAPS_MAP_ID', 'PLACEHOLDER_MAP');
    vi.stubEnv('VITE_FIREBASE_VAPID_KEY', '');
    expect(isMapsConfigured()).toBe(false);
    expect(getMapsMapId()).toBe('');
    expect(isFcmConfigured()).toBe(false);

    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'AIzaSyValidClientMapsKey12345');
    vi.stubEnv('VITE_GOOGLE_MAPS_MAP_ID', '8e0a97af9386fef');
    vi.stubEnv('VITE_FIREBASE_VAPID_KEY', 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFg');
    expect(isMapsConfigured()).toBe(true);
    expect(getMapsMapId()).toBe('8e0a97af9386fef');
    expect(isFcmConfigured()).toBe(true);
  });
});
