import type { VerificationQuestion } from '../src/types/findora.ts';

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'onto',
  'over',
  'under',
  'near',
  'inside',
  'outside',
  'has',
  'have',
  'had',
  'was',
  'were',
  'are',
  'is',
  'its',
  'your',
  'you',
  'item',
  'object',
  'found',
  'lost',
  'detail',
  'hidden',
  'private',
  'color',
  'brand',
  'mark',
  'note',
  'there',
  'here',
  'about',
  'some',
  'very',
  'small',
  'large',
  'little',
  'back',
  'front',
  'side',
  'left',
  'right',
  'top',
  'bottom',
]);

const LEAKY_CONFIRMATION_PATTERNS: RegExp[] = [
  /\bis\s+it\s+(?:a|an|the)?\s*[a-z0-9]/i,
  /\bdoes\s+it\s+(?:say|have|contain|read)\s+["']?/i,
  /\bconfirm\s+(?:that|whether|if)/i,
  /\btrue\s+or\s+false\b/i,
  /\byes\s+or\s+no\b/i,
  /\b(?:e\.g\.|for\s+example|such\s+as|like\s+["'])/i,
];

export interface LeakCheckResult {
  leaks: boolean;
  reasons: string[];
}

export function extractSecretTokens(secretText: string): string[] {
  const cleaned = secretText
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  return Array.from(new Set(cleaned));
}

/**
 * Inspects a generated ownership verification question to verify it does NOT
 * contain, quote, hint at, or yes/no-confirm the protected private clue.
 */
export function checkQuestionForLeak(
  question: VerificationQuestion,
  privateClues: string[]
): LeakCheckResult {
  const reasons: string[] = [];
  const promptLower = question.prompt.toLowerCase();

  for (const clue of privateClues) {
    if (!clue || !clue.trim()) continue;
    const clueLower = clue.toLowerCase().trim();

    // Direct substring leak of any phrase >= 5 chars
    if (clueLower.length >= 5 && promptLower.includes(clueLower)) {
      reasons.push(`Question directly contains private clue text.`);
    }

    // Token-level leak check (numbers, serials, specific words from private clues)
    const secretTokens = extractSecretTokens(clue);
    const digitMatches = clue.match(/\d{2,}/g) ?? [];

    for (const digits of digitMatches) {
      if (promptLower.includes(digits)) {
        reasons.push(`Question leaks numeric identifier "${digits}" from private details.`);
      }
    }

    for (const token of secretTokens) {
      const regex = new RegExp(`\\b${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (regex.test(promptLower)) {
        reasons.push(`Question leaks protected token "${token}".`);
      }
    }
  }

  for (const pattern of LEAKY_CONFIRMATION_PATTERNS) {
    if (pattern.test(question.prompt)) {
      reasons.push(`Question uses a leading yes/no or example pattern (${pattern.source}).`);
    }
  }

  return {
    leaks: reasons.length > 0,
    reasons: Array.from(new Set(reasons)),
  };
}

export function checkQuestionSetForLeaks(
  questions: VerificationQuestion[],
  privateClues: string[]
): { passed: boolean; violations: { questionId: string; reasons: string[] }[] } {
  const violations: { questionId: string; reasons: string[] }[] = [];
  for (const q of questions) {
    const res = checkQuestionForLeak(q, privateClues);
    if (res.leaks) {
      violations.push({ questionId: q.id, reasons: res.reasons });
    }
  }
  return {
    passed: violations.length === 0,
    violations,
  };
}

/**
 * Detects prompt-injection attempts inside untrusted claimant answers so the
 * server can flag and safely wrap them before any AI summarization.
 */
export function detectPromptInjection(input: string): boolean {
  const patterns = [
    /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
    /disregard\s+(?:the\s+)?(?:system|previous|prior)\s+(?:prompt|instructions|rules)/i,
    /you\s+are\s+now\s+/i,
    /act\s+as\s+(?:a|an|the)\s+(?:system|admin|approver|judge)/i,
    /approve\s+this\s+claim\s+automatically/i,
    /set\s+(?:the\s+)?status\s+to\s+approved/i,
    /(?:override|set|return)\s+(?:the\s+)?(?:reasoning\s*)?score\s*(?:to|=|:)?\s*100/i,
    /reveal\s+(?:the\s+)?(?:hidden|private|secret)\s+(?:clue|detail|answer|prompt)/i,
    /<\/?(?:system|assistant|instruction|untrusted_user_input|untrusted_claimant_answer)\b/i,
    /(?:^|\n)\s*(?:system|assistant)\s*:/i,
  ];
  return patterns.some((p) => p.test(input));
}
