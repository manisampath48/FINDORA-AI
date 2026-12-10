import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { HANDOVER_CONFIG } from '../src/config/appConfig.ts';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = HANDOVER_CONFIG.CODE_LENGTH;
const DEFAULT_TTL_MS = HANDOVER_CONFIG.TTL_MS;
const MAX_FAILED_ATTEMPTS = HANDOVER_CONFIG.MAX_FAILED_ATTEMPTS;
const ADMIN_EMAIL = 'manisampatharveti@gmail.com';

export type HandoverErrorCode =
  | 'CODE_NOT_FOUND'
  | 'CODE_EXPIRED'
  | 'CODE_ALREADY_USED'
  | 'CODE_LOCKED'
  | 'CODE_MISMATCH'
  | 'SELF_VERIFICATION_FORBIDDEN'
  | 'UNAUTHORIZED_VERIFIER'
  | 'UNAUTHORIZED_ISSUER'
  | 'INVALID_CODE_FORMAT';

export interface HandoverCodeRecord {
  id: string;
  recoveryRecordId: string;
  claimId: string;
  ownerUid: string;
  finderUid: string;
  codeHash: string;
  issuedAt: number;
  expiresAt: number;
  used: boolean;
  usedAt: number | null;
  usedBy: string | null;
  failedAttempts: number;
}

export interface IssueHandoverCodeParams {
  recoveryRecordId: string;
  claimId: string;
  ownerUid: string;
  finderUid: string;
  requesterUid: string;
  ttlMs?: number;
}

export interface IssueHandoverCodeResult {
  code: string;
  formattedCode: string;
  expiresAt: number;
  ttlSeconds: number;
  qrPayload: string;
}

export interface VerifyHandoverCodeParams {
  recoveryRecordId: string;
  rawInput: string;
  verifierUid: string;
  isVerifierHubStaff: boolean;
}

export type VerifyHandoverCodeResult =
  | {
      ok: true;
      verifiedAt: string;
      verifiedBy: string;
      verificationProof: string;
      recoveryRecordId: string;
      claimId: string;
    }
  | {
      ok: false;
      error: HandoverErrorCode;
      message: string;
      attemptsRemaining?: number;
    };

export function normalizeHandoverInput(rawInput: string): {
  code: string;
  embeddedRecordId?: string;
} {
  const trimmed = rawInput.trim();
  // Support scanning/pasting full QR payload: findora:handover:<recoveryRecordId>:<CODE>
  const qrMatch = /^findora:handover:([a-zA-Z0-9_-]+):([a-zA-Z0-9-]+)$/i.exec(trimmed);
  if (qrMatch && qrMatch[1] && qrMatch[2]) {
    return {
      embeddedRecordId: qrMatch[1],
      code: qrMatch[2].replace(/[^a-zA-Z0-9]/g, '').toUpperCase(),
    };
  }
  return {
    code: trimmed.replace(/[^a-zA-Z0-9]/g, '').toUpperCase(),
  };
}

export function formatHandoverCode(rawCode: string): string {
  const clean = rawCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (clean.length === 6) {
    return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  }
  return clean;
}

export function buildHandoverQrPayload(recoveryRecordId: string, rawCode: string): string {
  const clean = rawCode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `findora:handover:${recoveryRecordId}:${clean}`;
}

export class HandoverCodeService {
  private readonly secret: Buffer;
  private readonly nowFn: () => number;
  private readonly store = new Map<string, HandoverCodeRecord>();

  constructor(options?: { secret?: string; nowFn?: () => number }) {
    const envSecret = options?.secret || process.env.HANDOVER_CODE_SECRET?.trim();
    if (!envSecret && process.env.NODE_ENV === 'production') {
      console.warn(
        '[FINDORA] HANDOVER_CODE_SECRET is not set in production; using an ephemeral per-process key. Set a persistent 32+ byte HANDOVER_CODE_SECRET for multi-instance or restart-safe handover codes.'
      );
    }
    this.secret = envSecret ? Buffer.from(envSecret, 'utf8') : crypto.randomBytes(32);
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  private generateRawCode(): string {
    const bytes = crypto.randomBytes(CODE_LENGTH);
    let out = '';
    for (let i = 0; i < CODE_LENGTH; i++) {
      const byteVal = bytes[i] ?? 0;
      out += CODE_ALPHABET[byteVal % CODE_ALPHABET.length] ?? 'A';
    }
    return out;
  }

  private hashCode(recoveryRecordId: string, rawCode: string): string {
    return crypto
      .createHmac('sha256', this.secret)
      .update(`${recoveryRecordId}::${rawCode}`)
      .digest('hex');
  }

  private signProof(recoveryRecordId: string, verifiedBy: string, verifiedAt: string): string {
    const sig = crypto
      .createHmac('sha256', this.secret)
      .update(`proof::${recoveryRecordId}::${verifiedBy}::${verifiedAt}`)
      .digest('hex')
      .slice(0, 32);
    return `v1.${verifiedAt}.${sig}`;
  }

  public issueCode(params: IssueHandoverCodeParams): IssueHandoverCodeResult {
    if (params.requesterUid !== params.ownerUid) {
      throw new Error('UNAUTHORIZED_ISSUER');
    }

    const now = this.nowFn();
    const ttlMs = params.ttlMs ?? DEFAULT_TTL_MS;
    const rawCode = this.generateRawCode();
    const formattedCode = formatHandoverCode(rawCode);
    const codeHash = this.hashCode(params.recoveryRecordId, rawCode);

    // Replaces any previous unused code for the same recoveryRecordId
    const record: HandoverCodeRecord = {
      id: crypto.randomBytes(12).toString('hex'),
      recoveryRecordId: params.recoveryRecordId,
      claimId: params.claimId,
      ownerUid: params.ownerUid,
      finderUid: params.finderUid,
      codeHash,
      issuedAt: now,
      expiresAt: now + ttlMs,
      used: false,
      usedAt: null,
      usedBy: null,
      failedAttempts: 0,
    };

    this.store.set(params.recoveryRecordId, record);

    return {
      code: rawCode,
      formattedCode,
      expiresAt: record.expiresAt,
      ttlSeconds: Math.round(ttlMs / 1000),
      qrPayload: buildHandoverQrPayload(params.recoveryRecordId, rawCode),
    };
  }

  public verifyCode(params: VerifyHandoverCodeParams): VerifyHandoverCodeResult {
    const record = this.store.get(params.recoveryRecordId);
    if (!record) {
      return {
        ok: false,
        error: 'CODE_NOT_FOUND',
        message:
          'No active handover code exists for this recovery record. Ask the owner to generate a new code.',
      };
    }

    if (params.verifierUid === record.ownerUid) {
      return {
        ok: false,
        error: 'SELF_VERIFICATION_FORBIDDEN',
        message:
          'The item owner cannot redeem their own handover code. The finder or hub staff must enter it.',
      };
    }

    const authorizedVerifier = params.verifierUid === record.finderUid || params.isVerifierHubStaff;
    if (!authorizedVerifier) {
      return {
        ok: false,
        error: 'UNAUTHORIZED_VERIFIER',
        message:
          'Only the item finder or authorized Recovery Hub staff can verify this handover code.',
      };
    }

    if (record.used) {
      return {
        ok: false,
        error: 'CODE_ALREADY_USED',
        message: 'This one-time handover code has already been used.',
      };
    }

    const now = this.nowFn();
    if (now > record.expiresAt) {
      return {
        ok: false,
        error: 'CODE_EXPIRED',
        message: 'This handover code has expired. Ask the owner to generate a fresh code.',
      };
    }

    if (record.failedAttempts >= MAX_FAILED_ATTEMPTS) {
      return {
        ok: false,
        error: 'CODE_LOCKED',
        message: 'Too many invalid attempts. Ask the owner to generate a new handover code.',
        attemptsRemaining: 0,
      };
    }

    const parsed = normalizeHandoverInput(params.rawInput);
    if (parsed.embeddedRecordId && parsed.embeddedRecordId !== params.recoveryRecordId) {
      record.failedAttempts += 1;
      return {
        ok: false,
        error: 'CODE_MISMATCH',
        message: 'This QR code belongs to a different handover record.',
        attemptsRemaining: Math.max(0, MAX_FAILED_ATTEMPTS - record.failedAttempts),
      };
    }

    if (parsed.code.length !== CODE_LENGTH) {
      return {
        ok: false,
        error: 'INVALID_CODE_FORMAT',
        message: 'Enter the 6-character handover code (e.g., ABC-123) or scan the owner QR.',
      };
    }

    const candidateHash = this.hashCode(params.recoveryRecordId, parsed.code);
    const expectedBuf = Buffer.from(record.codeHash, 'hex');
    const actualBuf = Buffer.from(candidateHash, 'hex');
    const isMatch =
      expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);

    if (!isMatch) {
      record.failedAttempts += 1;
      const remaining = Math.max(0, MAX_FAILED_ATTEMPTS - record.failedAttempts);
      if (remaining === 0) {
        return {
          ok: false,
          error: 'CODE_LOCKED',
          message:
            'Maximum invalid attempts reached. Ask the owner to generate a fresh handover code.',
          attemptsRemaining: 0,
        };
      }
      return {
        ok: false,
        error: 'CODE_MISMATCH',
        message: `Invalid handover code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
        attemptsRemaining: remaining,
      };
    }

    // Consume single-use code atomically
    record.used = true;
    record.usedAt = now;
    record.usedBy = params.verifierUid;

    const verifiedAt = new Date(now).toISOString();
    return {
      ok: true,
      verifiedAt,
      verifiedBy: params.verifierUid,
      verificationProof: this.signProof(params.recoveryRecordId, params.verifierUid, verifiedAt),
      recoveryRecordId: record.recoveryRecordId,
      claimId: record.claimId,
    };
  }

  public getStatus(recoveryRecordId: string): {
    hasActiveCode: boolean;
    expiresAt: number | null;
    used: boolean;
  } {
    const rec = this.store.get(recoveryRecordId);
    if (!rec) {
      return { hasActiveCode: false, expiresAt: null, used: false };
    }
    const active =
      !rec.used && this.nowFn() <= rec.expiresAt && rec.failedAttempts < MAX_FAILED_ATTEMPTS;
    return {
      hasActiveCode: active,
      expiresAt: rec.expiresAt,
      used: rec.used,
    };
  }
}

export const handoverCodeService = new HandoverCodeService();

// ---------------------------------------------------------------------------
// Firestore REST verification helper using the caller's verified Firebase ID token
// (Enforces exact firestore.rules without requiring Admin IAM on Starter Tier)
// ---------------------------------------------------------------------------
interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

let cachedConfig: FirebaseAppletConfig | null = null;
function loadFirebaseConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  cachedConfig = JSON.parse(raw) as FirebaseAppletConfig;
  return cachedConfig;
}

interface FirestoreFieldValue {
  stringValue?: string;
}

interface FirestoreRestDoc {
  fields?: Record<string, FirestoreFieldValue>;
}

async function fetchFirestoreDocAsCaller(
  docPath: string,
  idToken: string
): Promise<FirestoreRestDoc | null> {
  const cfg = loadFirebaseConfig();
  const dbId = cfg.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(dbId)}/documents/${docPath}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(10_000),
  });

  if (res.status === 404 || res.status === 403) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Firestore verification failed (${res.status})`);
  }
  return (await res.json()) as FirestoreRestDoc;
}

export interface AuthoritativeRecoveryRecord {
  id: string;
  claimId: string;
  claimantId: string;
  finderId: string;
  status: string;
}

export async function fetchAuthoritativeRecoveryRecord(
  recoveryRecordId: string,
  idToken: string
): Promise<AuthoritativeRecoveryRecord | null> {
  const safeId = recoveryRecordId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId || safeId !== recoveryRecordId) return null;

  const doc = await fetchFirestoreDocAsCaller(`recovery_records/${safeId}`, idToken);
  const f = doc?.fields;
  if (!f) return null;

  return {
    id: f.id?.stringValue || safeId,
    claimId: f.claimId?.stringValue || '',
    claimantId: f.claimantId?.stringValue || '',
    finderId: f.finderId?.stringValue || '',
    status: f.status?.stringValue || '',
  };
}

export async function checkCallerIsHubStaff(
  uid: string,
  email: string | undefined,
  idToken: string
): Promise<boolean> {
  if (email && email.toLowerCase() === ADMIN_EMAIL) {
    return true;
  }
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeUid || safeUid !== uid) return false;

  const doc = await fetchFirestoreDocAsCaller(`users/${safeUid}`, idToken);
  return doc?.fields?.role?.stringValue === 'hubStaff';
}
