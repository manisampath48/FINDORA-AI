const PLACEHOLDER_PATTERNS = [
  /^MY_/i,
  /^YOUR_/i,
  /^REPLACE_/i,
  /^TODO/i,
  /^PLACEHOLDER/i,
  /^CHANGEME/i,
  /^EXAMPLE/i,
  /^<.*>$/,
  /^(null|undefined|none|n\/a|xxx+)$/i,
];

/**
 * Validates that an environment configuration value is present, non-empty,
 * meets minimum length, and is not a template placeholder.
 */
export function isValidEnvValue(value: unknown, minLength = 10): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed.length < minLength) return false;
  return !PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export interface ConfigValidationSummary {
  geminiConfigured: boolean;
  mapsConfigured: boolean;
  mapsMapIdConfigured: boolean;
  fcmConfigured: boolean;
  missingRequired: string[];
  missingOptional: string[];
}

export function validateAppConfig(
  env: Record<string, string | undefined>
): ConfigValidationSummary {
  const geminiConfigured = isValidEnvValue(env.GEMINI_API_KEY, 10);
  const mapsConfigured = isValidEnvValue(env.VITE_GOOGLE_MAPS_API_KEY, 10);
  const mapsMapIdConfigured = isValidEnvValue(env.VITE_GOOGLE_MAPS_MAP_ID, 4);
  const fcmConfigured = isValidEnvValue(env.VITE_FIREBASE_VAPID_KEY, 10);

  const missingRequired: string[] = [];
  const missingOptional: string[] = [];

  if (!geminiConfigured) missingRequired.push('GEMINI_API_KEY');
  if (!mapsConfigured) missingOptional.push('VITE_GOOGLE_MAPS_API_KEY');
  if (!mapsMapIdConfigured) missingOptional.push('VITE_GOOGLE_MAPS_MAP_ID');
  if (!fcmConfigured) missingOptional.push('VITE_FIREBASE_VAPID_KEY');

  return {
    geminiConfigured,
    mapsConfigured,
    mapsMapIdConfigured,
    fcmConfigured,
    missingRequired,
    missingOptional,
  };
}
