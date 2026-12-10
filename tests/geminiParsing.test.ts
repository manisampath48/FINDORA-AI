import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockGenerateContent = vi.fn();

vi.mock('@google/genai', () => {
  class MockGoogleGenAI {
    models = {
      generateContent: (...args: unknown[]) => mockGenerateContent(...args),
    };
  }
  return {
    GoogleGenAI: MockGoogleGenAI,
    ThinkingLevel: { LOW: 'LOW', MEDIUM: 'MEDIUM' },
    Type: {
      OBJECT: 'OBJECT',
      STRING: 'STRING',
      ARRAY: 'ARRAY',
      INTEGER: 'INTEGER',
    },
  };
});

import {
  clearGeminiCache,
  extractItemAttributes,
  GeminiSetupError,
  generateLeakCheckedQuestions,
  parseGeminiJson,
  scoreMatchWithGemini,
} from '../server/gemini';
import { checkQuestionSetForLeaks } from '../server/leakGuard';

const ORIGINAL_GEMINI_KEY = process.env.GEMINI_API_KEY;

describe('Gemini Response Parsing, Retries & Zero-Leak Regeneration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearGeminiCache();
    process.env.GEMINI_API_KEY = 'AIzaSyRealTestKeyValue1234567890';
  });

  afterEach(() => {
    if (ORIGINAL_GEMINI_KEY === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = ORIGINAL_GEMINI_KEY;
    }
  });

  describe('parseGeminiJson helper', () => {
    it('parses valid raw JSON and markdown-fenced JSON objects', () => {
      expect(parseGeminiJson<{ a: number }>('{"a": 42}')).toEqual({ a: 42 });
      expect(parseGeminiJson<{ ok: boolean }>('```json\n{"ok": true}\n```')).toEqual({ ok: true });
    });

    it('rejects empty strings, invalid JSON syntax, and non-object JSON payloads', () => {
      expect(() => parseGeminiJson('')).toThrow(/INVALID_GEMINI_JSON/);
      expect(() => parseGeminiJson(undefined)).toThrow(/INVALID_GEMINI_JSON/);
      expect(() => parseGeminiJson('{broken json')).toThrow(/INVALID_GEMINI_JSON/);
      expect(() => parseGeminiJson('["array", "not", "object"]')).toThrow(/INVALID_GEMINI_JSON/);
    });
  });

  describe('extractItemAttributes with mocked Gemini calls', () => {
    const sampleInput = {
      type: 'lost' as const,
      title: 'Black Sony Wireless Earbuds',
      category: 'electronics' as const,
      description: 'Matte black Sony wireless earbuds charging case lost near Central Station.',
      distinctiveTraits: 'Small scratch on lid',
      sourceLanguage: 'en' as const,
    };

    it('parses valid JSON response and caches subsequent identical requests', async () => {
      mockGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({
          category: 'electronics',
          colors: ['Obsidian'],
          brand: 'Sony',
          shape: 'compact oval case',
          materials: ['matte plastic'],
          marks: ['small scratch on lid'],
          keywords: ['sony', 'earbuds', 'charging case'],
          summary: 'Black Sony wireless earbuds charging case with lid scratch.',
          detectedLanguage: 'en',
        }),
      });

      const first = await extractItemAttributes(sampleInput);
      const second = await extractItemAttributes(sampleInput);

      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
      expect(first.brand).toBe('sony');
      expect(first.colors).toEqual(['black']);
      expect(first.source).toBe('text-only');
      expect(second).toEqual(first);
    });

    it('retries automatically when Gemini returns invalid JSON and succeeds on retry', async () => {
      mockGenerateContent
        .mockResolvedValueOnce({ text: 'Sorry, here is the response: {invalid json' })
        .mockResolvedValueOnce({
          text: '```json\n{"category":"electronics","colors":["black"],"brand":"Sony","shape":"case","materials":["plastic"],"marks":[],"keywords":["earbuds"],"summary":"Sony earbuds case","detectedLanguage":"en"}\n```',
        });

      const result = await extractItemAttributes({
        ...sampleInput,
        title: 'Retry Invalid JSON Test Earbuds',
      });

      expect(mockGenerateContent).toHaveBeenCalledTimes(2);
      expect(result.brand).toBe('sony');
      expect(result.colors).toEqual(['black']);
    });

    it('fails after exhausting retries when every Gemini response is invalid JSON', async () => {
      mockGenerateContent
        .mockResolvedValueOnce({ text: 'not json 1' })
        .mockResolvedValueOnce({ text: 'not json 2' })
        .mockResolvedValueOnce({ text: 'not json 3' });

      await expect(
        extractItemAttributes({
          ...sampleInput,
          title: 'Always Invalid JSON Test',
        })
      ).rejects.toThrow(/INVALID_GEMINI_JSON/);

      expect(mockGenerateContent).toHaveBeenCalledTimes(3);
    });

    it('retries transient 503 errors but does not retry non-retryable 403/API_KEY_INVALID errors', async () => {
      mockGenerateContent
        .mockRejectedValueOnce(new Error('503 Service Unavailable'))
        .mockResolvedValueOnce({
          text: JSON.stringify({
            category: 'electronics',
            colors: ['navy'],
            brand: 'Apple',
            shape: 'rectangle',
            materials: ['aluminum'],
            marks: [],
            keywords: ['laptop'],
            summary: 'Navy Apple laptop',
            detectedLanguage: 'en',
          }),
        });

      const recovered = await extractItemAttributes({
        ...sampleInput,
        title: 'Transient 503 Recovery Laptop',
      });
      expect(mockGenerateContent).toHaveBeenCalledTimes(2);
      expect(recovered.brand).toBe('apple');

      mockGenerateContent.mockReset();
      mockGenerateContent.mockRejectedValueOnce(new Error('403 API_KEY_INVALID'));

      await expect(
        extractItemAttributes({
          ...sampleInput,
          title: 'Non-retryable 403 Item',
        })
      ).rejects.toThrow(/API_KEY_INVALID/);
      expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    });

    it('throws GeminiSetupError when GEMINI_API_KEY is missing or placeholder', async () => {
      process.env.GEMINI_API_KEY = 'MY_GEMINI_API_KEY';

      await expect(extractItemAttributes(sampleInput)).rejects.toBeInstanceOf(GeminiSetupError);
      expect(mockGenerateContent).not.toHaveBeenCalled();
    });
  });

  describe('scoreMatchWithGemini', () => {
    const baseSummary = {
      title: 'Black Sony Earbuds',
      category: 'electronics' as const,
      description: 'Matte black Sony wireless earbuds case',
      distinctiveTraits: 'Light scuff on hinge',
      locationArea: 'Central Station',
      eventTime: '2026-12-08T10:00:00.000Z',
      extractedAttributes: {
        category: 'electronics' as const,
        colors: ['black'],
        brand: 'sony',
        shape: 'case',
        materials: ['plastic'],
        marks: ['scuff'],
        keywords: ['earbuds'],
        summary: 'Black Sony earbuds case',
        source: 'text-only' as const,
        analyzedAt: '2026-12-08T10:05:00.000Z',
      },
    };

    it('parses valid match score, clamps bounds, and retries invalid JSON once', async () => {
      mockGenerateContent.mockResolvedValueOnce({ text: '{bad' }).mockResolvedValueOnce({
        text: JSON.stringify({
          reasoningScore: 140,
          explanation: 'Same brand and color; ownership still requires verification.',
        }),
      });

      const res = await scoreMatchWithGemini(baseSummary, baseSummary);
      expect(mockGenerateContent).toHaveBeenCalledTimes(2);
      expect(res.reasoningScore).toBe(100);
      expect(res.explanation).toContain('verification');
    });
  });

  describe('generateLeakCheckedQuestions (non-revealing verification)', () => {
    const privateClue = 'Blue Pikachu sticker inside battery cover and serial 88421';

    it('rejects a generated question set that leaks a private clue and regenerates clean questions', async () => {
      // Attempt 1 leaks "Pikachu" and "88421"
      mockGenerateContent
        .mockResolvedValueOnce({
          text: JSON.stringify({
            questions: [
              {
                id: 'q1',
                topic: 'Sticker',
                prompt: 'What color is the Pikachu sticker inside the battery cover?',
              },
              {
                id: 'q2',
                topic: 'Serial',
                prompt: 'Please confirm the serial number ending in 88421.',
              },
              {
                id: 'q3',
                topic: 'Location',
                prompt: 'Describe where you last used this item before losing it.',
              },
            ],
          }),
        })
        // Attempt 2 returns clean open-ended non-revealing questions
        .mockResolvedValueOnce({
          text: JSON.stringify({
            questions: [
              {
                id: 'q1',
                topic: 'Interior Detail',
                prompt:
                  'Describe any decals, engravings, or customizations found under the casing.',
              },
              {
                id: 'q2',
                topic: 'Identifiers',
                prompt:
                  'Provide any unique identifier, number, or inscription present on the device.',
              },
              {
                id: 'q3',
                topic: 'Usage Context',
                prompt: 'Describe the exact circumstances and place where you last had this item.',
              },
            ],
          }),
        });

      const res = await generateLeakCheckedQuestions({
        itemTitle: 'Black Sony Wireless Earbuds',
        category: 'electronics',
        publicDescription: 'Matte black wireless earbuds found near Central Station.',
        distinctiveTraits: 'Light scuff on hinge',
        privateClue,
      });

      expect(res.regenerationAttempts).toBe(1);
      expect(res.questions).toHaveLength(3);
      expect(checkQuestionSetForLeaks(res.questions, [privateClue]).passed).toBe(true);
    });

    it('falls back to deterministic non-revealing questions if all 3 Gemini attempts leak the clue', async () => {
      const leakyPayload = {
        text: JSON.stringify({
          questions: [
            { id: 'q1', topic: 'Sticker', prompt: 'Describe the Pikachu decal inside the lid.' },
            { id: 'q2', topic: 'Serial', prompt: 'Is the serial 88421 printed underneath?' },
            { id: 'q3', topic: 'Context', prompt: 'Where did you drop the device?' },
          ],
        }),
      };

      mockGenerateContent
        .mockResolvedValueOnce(leakyPayload)
        .mockResolvedValueOnce(leakyPayload)
        .mockResolvedValueOnce(leakyPayload);

      const res = await generateLeakCheckedQuestions({
        itemTitle: 'Black Sony Wireless Earbuds',
        category: 'electronics',
        publicDescription: 'Matte black wireless earbuds found near Central Station.',
        distinctiveTraits: 'Light scuff on hinge',
        privateClue,
      });

      expect(res.regenerationAttempts).toBe(3);
      expect(res.questions).toHaveLength(3);
      expect(checkQuestionSetForLeaks(res.questions, [privateClue]).passed).toBe(true);
    });
  });
});
