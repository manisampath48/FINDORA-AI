import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { ERROR_MESSAGES, PAGINATION_LIMITS, VERIFICATION_CONFIG } from '../../config/appConfig';
import { db } from '../firebase';
import { handleFirestoreError, OperationType } from '../firestoreErrors';
import { AppError, logStructuredWarning } from '../errors';
import { apiVerifyHandoverCode } from '../apiClient';
import { LIMITS, sanitizeText } from '../validation';
import type {
  ClaimRecord,
  RecoveryAuditEntry,
  RecoveryHub,
  RecoveryRecord,
  UserRole,
} from '../../types/findora';
import { createDeduplicatedNotification } from './notifications';
import { generateId, mergeDocsById } from './shared';

function appendAuditEntry(
  trail: ReadonlyArray<RecoveryAuditEntry>,
  entry: RecoveryAuditEntry
): RecoveryAuditEntry[] {
  return [...trail, entry].slice(-VERIFICATION_CONFIG.RECOVERY_AUDIT_TRAIL_LIMIT);
}

/**
 * Fetches all active Recovery Hub locations available for safe physical handovers.
 */
export async function fetchActiveHubs(): Promise<RecoveryHub[]> {
  try {
    const q = query(
      collection(db, 'hubs'),
      where('active', '==', true),
      limit(PAGINATION_LIMITS.ACTIVE_HUBS)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as RecoveryHub);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'hubs');
  }
}

/**
 * Registers a new active Recovery Hub (restricted to Hub Staff under Firestore Security Rules).
 *
 * @param params - Hub metadata, geographic coordinates, operating hours, and staff email.
 */
export async function createRecoveryHub(params: {
  name: string;
  address: string;
  lat: number;
  lng: number;
  hours: string;
  contactInstructions: string;
  staffEmail: string;
}): Promise<RecoveryHub> {
  const hubId = generateId('hub');
  const hubDoc = {
    id: hubId,
    name: sanitizeText(params.name, 150),
    address: sanitizeText(params.address, 300),
    lat: params.lat,
    lng: params.lng,
    hours: sanitizeText(params.hours, 160),
    contactInstructions: sanitizeText(params.contactInstructions, 500),
    staffEmails: [params.staffEmail.toLowerCase()],
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'hubs', hubId), hubDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `hubs/${hubId}`);
  }

  return {
    ...hubDoc,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Fetches recovery handover records visible to the authenticated user (all records for
 * Hub Staff, or participant-scoped records for claimants and finders).
 *
 * @param uid - Authenticated user ID.
 * @param isHubStaff - Whether the caller holds the `hubStaff` role.
 */
export async function fetchRecoveryRecords(
  uid: string,
  isHubStaff: boolean
): Promise<RecoveryRecord[]> {
  try {
    if (isHubStaff) {
      const snap = await getDocs(
        query(
          collection(db, 'recovery_records'),
          limit(PAGINATION_LIMITS.HUB_STAFF_RECOVERY_RECORDS)
        )
      );
      return snap.docs.map((d) => d.data() as RecoveryRecord);
    }
    const [asClaimant, asFinder] = await Promise.all([
      getDocs(
        query(
          collection(db, 'recovery_records'),
          where('claimantId', '==', uid),
          limit(PAGINATION_LIMITS.USER_RECOVERY_RECORDS_PER_ROLE)
        )
      ),
      getDocs(
        query(
          collection(db, 'recovery_records'),
          where('finderId', '==', uid),
          limit(PAGINATION_LIMITS.USER_RECOVERY_RECORDS_PER_ROLE)
        )
      ),
    ]);
    return mergeDocsById<RecoveryRecord>(asClaimant.docs, asFinder.docs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'recovery_records');
  }
}

/**
 * Schedules a Recovery Hub handover slot for an approved ownership claim and notifies
 * the counterparty.
 *
 * @param params - Approved claim, selected Recovery Hub, time slot, and coordination note.
 * @throws {@link AppError} if the claim is not yet approved.
 */
export async function scheduleRecoveryHandover(params: {
  claim: ClaimRecord;
  hub: RecoveryHub;
  handoverSlot: string;
  coordinationNote: string;
  contactShared: string;
  actorId: string;
  actorRole: UserRole;
}): Promise<RecoveryRecord> {
  if (params.claim.status !== 'approved') {
    throw new AppError({
      code: 'RECOVERY_CLAIM_NOT_APPROVED',
      category: 'conflict',
      message: ERROR_MESSAGES.RECOVERY_REQUIRES_APPROVED_CLAIM,
      statusCode: 409,
    });
  }
  const canSchedule =
    params.actorId === params.claim.claimantId ||
    params.actorId === params.claim.finderId ||
    params.actorRole === 'hubStaff';
  if (!canSchedule) {
    throw new AppError({
      code: 'RECOVERY_SCHEDULE_UNAUTHORIZED',
      category: 'authorization',
      message:
        'Only the claim participants or authorized Recovery Hub staff can schedule a handover.',
      statusCode: 403,
    });
  }
  const recordId = generateId('rec');
  const nowIso = new Date().toISOString();
  const recordDoc = {
    id: recordId,
    claimId: params.claim.id,
    matchId: params.claim.matchId,
    lostItemId: params.claim.lostItemId,
    foundItemId: params.claim.foundItemId,
    itemTitle: params.claim.itemTitle,
    claimantId: params.claim.claimantId,
    finderId: params.claim.finderId,
    hubId: params.hub.id,
    hubName: params.hub.name,
    hubAddress: params.hub.address,
    handoverSlot: sanitizeText(params.handoverSlot, LIMITS.HANDOVER_SLOT_MAX),
    coordinationNote: sanitizeText(params.coordinationNote, LIMITS.COORDINATION_NOTE_MAX),
    contactShared: sanitizeText(params.contactShared, LIMITS.CONTACT_SHARED_MAX),
    status: 'scheduled' as const,
    auditTrail: [
      {
        event: 'handover_scheduled',
        actorId: params.actorId,
        actorRole: params.actorRole,
        at: nowIso,
        note: `Scheduled handover at ${params.hub.name} for ${params.handoverSlot}.`,
      },
    ],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'recovery_records', recordId), recordDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `recovery_records/${recordId}`);
  }

  const recipientId =
    params.actorId === params.claim.claimantId ? params.claim.finderId : params.claim.claimantId;
  await createDeduplicatedNotification({
    userId: recipientId,
    matchId: params.claim.matchId,
    eventType: 'recovery_update',
    title: `Handover scheduled at ${params.hub.name}`,
    body: `Slot: ${params.handoverSlot}. Open Recovery Hubs for verified coordination instructions.`,
    linkPath: '/recovery',
  });

  return {
    ...recordDoc,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Advances a Recovery Hub chain-of-custody milestone (`confirm_receipt`, `confirm_release`,
 * or owner-only `confirm_recovered`) with strict role checks and audit trail logging.
 *
 * @param params - Active recovery record, requested custody transition, actor info, and note.
 * @throws {@link AppError} if the actor lacks permission for the requested transition.
 */
export async function advanceRecoveryRecord(params: {
  record: RecoveryRecord;
  action: 'confirm_receipt' | 'confirm_release' | 'confirm_recovered';
  actorId: string;
  actorRole: UserRole;
  note: string;
}): Promise<RecoveryRecord> {
  if (params.record.status === 'recovered' || params.record.status === 'cancelled') {
    throw new AppError({
      code: 'RECOVERY_FINALIZED',
      category: 'conflict',
      message: 'This recovery record is already finalized and cannot be modified.',
      statusCode: 409,
    });
  }

  const nowIso = new Date().toISOString();
  const cleanNote = sanitizeText(params.note, 240);

  if (params.action === 'confirm_receipt') {
    if (params.actorRole !== 'hubStaff') {
      throw new AppError({
        code: 'RECOVERY_STAFF_REQUIRED',
        category: 'authorization',
        message: ERROR_MESSAGES.RECOVERY_HUB_STAFF_RECEIPT_ONLY,
        statusCode: 403,
      });
    }
    if (params.record.status !== 'scheduled') {
      throw new AppError({
        code: 'RECOVERY_INVALID_TRANSITION',
        category: 'conflict',
        message: 'Hub receipt can only be confirmed when the handover is scheduled.',
        statusCode: 409,
      });
    }
    const nextTrail = appendAuditEntry(params.record.auditTrail, {
      event: 'hub_receipt_confirmed',
      actorId: params.actorId,
      actorRole: params.actorRole,
      at: nowIso,
      note: cleanNote || 'Hub staff logged item into secure custody.',
    });

    try {
      await updateDoc(doc(db, 'recovery_records', params.record.id), {
        status: 'received_at_hub',
        hubReceiptConfirmedAt: nowIso,
        hubReceiptConfirmedBy: params.actorId,
        auditTrail: nextTrail,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `recovery_records/${params.record.id}`);
    }
    return {
      ...params.record,
      status: 'received_at_hub',
      hubReceiptConfirmedAt: nowIso,
      hubReceiptConfirmedBy: params.actorId,
      auditTrail: nextTrail,
    };
  }

  if (params.action === 'confirm_release') {
    if (params.actorRole !== 'hubStaff') {
      throw new AppError({
        code: 'RECOVERY_STAFF_REQUIRED',
        category: 'authorization',
        message: ERROR_MESSAGES.RECOVERY_HUB_STAFF_RELEASE_ONLY,
        statusCode: 403,
      });
    }
    if (params.record.status !== 'received_at_hub') {
      throw new AppError({
        code: 'RECOVERY_INVALID_TRANSITION',
        category: 'conflict',
        message: 'Hub release can only be confirmed after the item is received at the hub.',
        statusCode: 409,
      });
    }
    const nextTrail = appendAuditEntry(params.record.auditTrail, {
      event: 'hub_release_confirmed',
      actorId: params.actorId,
      actorRole: params.actorRole,
      at: nowIso,
      note: cleanNote || 'Hub staff verified claimant ID and released item.',
    });

    try {
      await updateDoc(doc(db, 'recovery_records', params.record.id), {
        status: 'released_by_hub',
        hubReleaseConfirmedAt: nowIso,
        hubReleaseConfirmedBy: params.actorId,
        auditTrail: nextTrail,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `recovery_records/${params.record.id}`);
    }
    return {
      ...params.record,
      status: 'released_by_hub',
      hubReleaseConfirmedAt: nowIso,
      hubReleaseConfirmedBy: params.actorId,
      auditTrail: nextTrail,
    };
  }

  if (params.record.claimantId !== params.actorId) {
    throw new AppError({
      code: 'RECOVERY_OWNER_REQUIRED',
      category: 'authorization',
      message: ERROR_MESSAGES.RECOVERY_OWNER_ONLY,
      statusCode: 403,
    });
  }
  const nextTrail = appendAuditEntry(params.record.auditTrail, {
    event: 'user_confirmed_recovered',
    actorId: params.actorId,
    actorRole: params.actorRole,
    at: nowIso,
    note: cleanNote || 'Owner confirmed physical receipt of the item.',
  });

  try {
    await updateDoc(doc(db, 'recovery_records', params.record.id), {
      status: 'recovered',
      userRecoveryConfirmedAt: nowIso,
      handoverVerificationMethod: 'owner_direct',
      auditTrail: nextTrail,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `recovery_records/${params.record.id}`);
  }

  try {
    await updateDoc(doc(db, 'items', params.record.lostItemId), {
      status: 'recovered',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    logStructuredWarning('dataService.recovery.markLostItemRecovered', err, {
      lostItemId: params.record.lostItemId,
    });
  }

  return {
    ...params.record,
    status: 'recovered',
    userRecoveryConfirmedAt: nowIso,
    handoverVerificationMethod: 'owner_direct',
    auditTrail: nextTrail,
  };
}

/**
 * Verifies a one-time cryptographic handover code server-side on behalf of the finder
 * or Hub Staff (preventing owner self-verification) and finalizes recovery status.
 *
 * @param params - Active recovery record, submitted code/QR payload, and verifier identity.
 * @throws {@link AppError} if the owner attempts self-verification or caller is unauthorized.
 */
export async function confirmRecoveryWithHandoverCode(params: {
  record: RecoveryRecord;
  rawCode: string;
  verifierId: string;
  verifierRole: UserRole;
}): Promise<RecoveryRecord> {
  if (params.record.status === 'recovered' || params.record.status === 'cancelled') {
    throw new AppError({
      code: 'RECOVERY_FINALIZED',
      category: 'conflict',
      message: 'This recovery record is already finalized and cannot be modified.',
      statusCode: 409,
    });
  }
  if (params.record.claimantId === params.verifierId) {
    throw new AppError({
      code: 'SELF_VERIFICATION_FORBIDDEN',
      category: 'authorization',
      message: ERROR_MESSAGES.HANDOVER_NO_SELF_VERIFY,
      statusCode: 403,
    });
  }
  if (params.record.finderId !== params.verifierId && params.verifierRole !== 'hubStaff') {
    throw new AppError({
      code: 'HANDOVER_VERIFIER_UNAUTHORIZED',
      category: 'authorization',
      message: ERROR_MESSAGES.HANDOVER_VERIFIER_ONLY,
      statusCode: 403,
    });
  }

  const verified = await apiVerifyHandoverCode(params.record.id, params.rawCode);
  const nowIso = verified.verifiedAt || new Date().toISOString();
  const nextTrail = appendAuditEntry(params.record.auditTrail, {
    event: 'handover_code_verified',
    actorId: params.verifierId,
    actorRole: params.verifierRole,
    at: nowIso,
    note: 'One-time owner handover code verified server-side; item marked recovered.',
  });

  try {
    await updateDoc(doc(db, 'recovery_records', params.record.id), {
      status: 'recovered',
      handoverCodeVerifiedAt: nowIso,
      handoverCodeVerifiedBy: params.verifierId,
      handoverVerificationMethod: 'otp_code',
      auditTrail: nextTrail,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `recovery_records/${params.record.id}`);
  }

  await createDeduplicatedNotification({
    userId: params.record.claimantId,
    matchId: params.record.matchId,
    eventType: 'recovery_update',
    title: `Recovery confirmed for ${params.record.itemTitle}`,
    body: 'Your one-time handover code was verified and the item recovery is now complete.',
    linkPath: '/recovery',
  });

  return {
    ...params.record,
    status: 'recovered',
    handoverCodeVerifiedAt: nowIso,
    handoverCodeVerifiedBy: params.verifierId,
    handoverVerificationMethod: 'otp_code',
    auditTrail: nextTrail,
  };
}
