import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { NOTIFICATION_CONFIG, PAGINATION_LIMITS } from '../../config/appConfig';
import { db } from '../firebase';
import { handleFirestoreError, OperationType } from '../firestoreErrors';
import { logStructuredWarning } from '../errors';
import { buildNotificationDedupeKey, sanitizeText } from '../validation';
import type { NotificationEventType, NotificationRecord } from '../../types/findora';
import { isMissingIndexError, toSortableMs } from './shared';

/**
 * Parameters for creating a transactionally deduplicated user notification.
 */
export interface CreateNotificationParams {
  userId: string;
  matchId: string;
  eventType: NotificationEventType;
  title: string;
  body: string;
  linkPath: string;
}

/**
 * Creates a deterministic, transactionally deduplicated notification document
 * (`notifications/{dedupeKey}`). Repeat notifications for the same `(userId, matchId, eventType)`
 * tuple are ignored to prevent alert spam.
 *
 * @param params - Notification recipient, event metadata, and message body.
 * @returns Whether a new notification document was written along with its dedupe key.
 */
export async function createDeduplicatedNotification(
  params: CreateNotificationParams
): Promise<{ written: boolean; dedupeKey: string }> {
  const dedupeKey = buildNotificationDedupeKey(params.userId, params.matchId, params.eventType);
  const notifRef = doc(db, 'notifications', dedupeKey);
  const now = Date.now();

  try {
    const written = await runTransaction(db, async (tx) => {
      const snap = await tx.get(notifRef);
      if (snap.exists()) {
        const data = snap.data() as NotificationRecord;
        if (typeof data.cooldownUntil === 'number' && data.cooldownUntil > now) {
          return false;
        }
        return false;
      }

      tx.set(notifRef, {
        id: dedupeKey,
        dedupeKey,
        userId: params.userId,
        matchId: params.matchId,
        eventType: params.eventType,
        title: sanitizeText(params.title, 160),
        body: sanitizeText(params.body, 500),
        linkPath: sanitizeText(params.linkPath, 200),
        read: false,
        cooldownUntil: now + NOTIFICATION_CONFIG.COOLDOWN_MS,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return true;
    });
    return { written, dedupeKey };
  } catch (err) {
    logStructuredWarning('dataService.notifications.createDeduplicatedNotification', err, {
      dedupeKey,
    });
    return { written: false, dedupeKey };
  }
}

/**
 * Fetches up to {@link PAGINATION_LIMITS.USER_NOTIFICATIONS} most recent notifications
 * for a signed-in user, with automatic fallback sorting if the composite index is building.
 *
 * @param uid - Authenticated user ID.
 */
export async function fetchUserNotifications(uid: string): Promise<NotificationRecord[]> {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(PAGINATION_LIMITS.USER_NOTIFICATIONS)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as NotificationRecord);
  } catch (err) {
    if (isMissingIndexError(err)) {
      try {
        const fallbackSnap = await getDocs(
          query(
            collection(db, 'notifications'),
            where('userId', '==', uid),
            limit(PAGINATION_LIMITS.USER_NOTIFICATIONS)
          )
        );
        return fallbackSnap.docs
          .map((d) => d.data() as NotificationRecord)
          .sort((a, b) => toSortableMs(b.createdAt) - toSortableMs(a.createdAt));
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'notifications');
      }
    }
    handleFirestoreError(err, OperationType.LIST, 'notifications');
  }
}

/**
 * Marks a single user notification as read in Firestore.
 *
 * @param notificationId - Document ID of the notification to update.
 */
export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}
