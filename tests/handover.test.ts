import { describe, expect, it } from 'vitest';
import {
  buildHandoverQrPayload,
  formatHandoverCode,
  HandoverCodeService,
  normalizeHandoverInput,
} from '../server/handoverService';

describe('HandoverCodeService (secure one-time handover codes)', () => {
  it('issues a 6-character formatted code and QR payload exclusively for the owner', () => {
    const now = 1_700_000_000_000;
    const svc = new HandoverCodeService({ secret: 'test-secret-key', nowFn: () => now });

    const issued = svc.issueCode({
      recoveryRecordId: 'rec_101',
      claimId: 'clm_101',
      ownerUid: 'owner_1',
      finderUid: 'finder_1',
      requesterUid: 'owner_1',
      ttlMs: 10 * 60 * 1000,
    });

    expect(issued.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(issued.formattedCode).toBe(formatHandoverCode(issued.code));
    expect(issued.formattedCode).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
    expect(issued.expiresAt).toBe(now + 10 * 60 * 1000);
    expect(issued.qrPayload).toBe(buildHandoverQrPayload('rec_101', issued.code));

    // Non-owner cannot issue a code
    expect(() =>
      svc.issueCode({
        recoveryRecordId: 'rec_101',
        claimId: 'clm_101',
        ownerUid: 'owner_1',
        finderUid: 'finder_1',
        requesterUid: 'finder_1',
      })
    ).toThrow('UNAUTHORIZED_ISSUER');
  });

  it('validates single-use code for the finder and rejects replay attempts', () => {
    const now = 1_700_000_000_000;
    const svc = new HandoverCodeService({ secret: 'test-secret-key', nowFn: () => now });

    const issued = svc.issueCode({
      recoveryRecordId: 'rec_202',
      claimId: 'clm_202',
      ownerUid: 'owner_1',
      finderUid: 'finder_1',
      requesterUid: 'owner_1',
    });

    const first = svc.verifyCode({
      recoveryRecordId: 'rec_202',
      rawInput: issued.formattedCode.toLowerCase(),
      verifierUid: 'finder_1',
      isVerifierHubStaff: false,
    });

    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.verifiedBy).toBe('finder_1');
      expect(first.verificationProof).toMatch(/^v1\./);
    }

    // Second use of the exact same code must fail (single-use enforcement)
    const replay = svc.verifyCode({
      recoveryRecordId: 'rec_202',
      rawInput: issued.formattedCode,
      verifierUid: 'finder_1',
      isVerifierHubStaff: false,
    });
    expect(replay.ok).toBe(false);
    if (!replay.ok) {
      expect(replay.error).toBe('CODE_ALREADY_USED');
    }
  });

  it('allows authorized hubStaff to verify via QR payload', () => {
    const now = 1_700_000_000_000;
    const svc = new HandoverCodeService({ secret: 'test-secret-key', nowFn: () => now });

    const issued = svc.issueCode({
      recoveryRecordId: 'rec_303',
      claimId: 'clm_303',
      ownerUid: 'owner_1',
      finderUid: 'finder_1',
      requesterUid: 'owner_1',
    });

    const parsed = normalizeHandoverInput(issued.qrPayload);
    expect(parsed.embeddedRecordId).toBe('rec_303');
    expect(parsed.code).toBe(issued.code);

    const verified = svc.verifyCode({
      recoveryRecordId: 'rec_303',
      rawInput: issued.qrPayload,
      verifierUid: 'staff_99',
      isVerifierHubStaff: true,
    });
    expect(verified.ok).toBe(true);
  });

  it('rejects expired codes', () => {
    let now = 1_700_000_000_000;
    const svc = new HandoverCodeService({ secret: 'test-secret-key', nowFn: () => now });

    const issued = svc.issueCode({
      recoveryRecordId: 'rec_404',
      claimId: 'clm_404',
      ownerUid: 'owner_1',
      finderUid: 'finder_1',
      requesterUid: 'owner_1',
      ttlMs: 5 * 60 * 1000,
    });

    // Advance clock past TTL
    now += 5 * 60 * 1000 + 1000;

    const expired = svc.verifyCode({
      recoveryRecordId: 'rec_404',
      rawInput: issued.formattedCode,
      verifierUid: 'finder_1',
      isVerifierHubStaff: false,
    });

    expect(expired.ok).toBe(false);
    if (!expired.ok) {
      expect(expired.error).toBe('CODE_EXPIRED');
    }
  });

  it('blocks owner self-verification and unauthorized third parties', () => {
    const svc = new HandoverCodeService({
      secret: 'test-secret-key',
      nowFn: () => 1_700_000_000_000,
    });
    const issued = svc.issueCode({
      recoveryRecordId: 'rec_505',
      claimId: 'clm_505',
      ownerUid: 'owner_1',
      finderUid: 'finder_1',
      requesterUid: 'owner_1',
    });

    const selfTry = svc.verifyCode({
      recoveryRecordId: 'rec_505',
      rawInput: issued.formattedCode,
      verifierUid: 'owner_1',
      isVerifierHubStaff: false,
    });
    expect(selfTry.ok).toBe(false);
    if (!selfTry.ok) {
      expect(selfTry.error).toBe('SELF_VERIFICATION_FORBIDDEN');
    }

    const strangerTry = svc.verifyCode({
      recoveryRecordId: 'rec_505',
      rawInput: issued.formattedCode,
      verifierUid: 'random_user',
      isVerifierHubStaff: false,
    });
    expect(strangerTry.ok).toBe(false);
    if (!strangerTry.ok) {
      expect(strangerTry.error).toBe('UNAUTHORIZED_VERIFIER');
    }
  });

  it('locks code after 5 invalid guesses and invalidates old code upon re-issue', () => {
    const svc = new HandoverCodeService({
      secret: 'test-secret-key',
      nowFn: () => 1_700_000_000_000,
    });
    const firstIssued = svc.issueCode({
      recoveryRecordId: 'rec_606',
      claimId: 'clm_606',
      ownerUid: 'owner_1',
      finderUid: 'finder_1',
      requesterUid: 'owner_1',
    });

    for (let i = 0; i < 4; i++) {
      const bad = svc.verifyCode({
        recoveryRecordId: 'rec_606',
        rawInput: 'AAA-AAA',
        verifierUid: 'finder_1',
        isVerifierHubStaff: false,
      });
      expect(bad.ok).toBe(false);
      if (!bad.ok) {
        expect(bad.error).toBe('CODE_MISMATCH');
      }
    }

    const fifth = svc.verifyCode({
      recoveryRecordId: 'rec_606',
      rawInput: 'AAA-AAA',
      verifierUid: 'finder_1',
      isVerifierHubStaff: false,
    });
    expect(fifth.ok).toBe(false);
    if (!fifth.ok) {
      expect(fifth.error).toBe('CODE_LOCKED');
    }

    // Even the correct code is now locked
    const afterLock = svc.verifyCode({
      recoveryRecordId: 'rec_606',
      rawInput: firstIssued.formattedCode,
      verifierUid: 'finder_1',
      isVerifierHubStaff: false,
    });
    expect(afterLock.ok).toBe(false);
    if (!afterLock.ok) {
      expect(afterLock.error).toBe('CODE_LOCKED');
    }

    // Re-issuing a fresh code invalidates the old code and unlocks verification with the new code
    const secondIssued = svc.issueCode({
      recoveryRecordId: 'rec_606',
      claimId: 'clm_606',
      ownerUid: 'owner_1',
      finderUid: 'finder_1',
      requesterUid: 'owner_1',
    });

    const oldTry = svc.verifyCode({
      recoveryRecordId: 'rec_606',
      rawInput: firstIssued.formattedCode,
      verifierUid: 'finder_1',
      isVerifierHubStaff: false,
    });
    expect(oldTry.ok).toBe(false);

    const freshOk = svc.verifyCode({
      recoveryRecordId: 'rec_606',
      rawInput: secondIssued.formattedCode,
      verifierUid: 'finder_1',
      isVerifierHubStaff: false,
    });
    expect(freshOk.ok).toBe(true);
  });
});
