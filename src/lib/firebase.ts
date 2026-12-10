import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { isValidEnvValue } from './configValidation';

export const BOOTSTRAPPED_ADMIN_EMAIL = 'manisampatharveti@gmail.com';

export const FIREBASE_PROJECT_INFO = {
  projectId: firebaseConfig.projectId,
  authDomain: firebaseConfig.authDomain,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
} as const;

export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// CRITICAL: Pass firestoreDatabaseId explicitly for Enterprise Firestore
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export function isFcmConfigured(): boolean {
  return isValidEnvValue(import.meta.env.VITE_FIREBASE_VAPID_KEY, 10);
}

export function isMapsConfigured(): boolean {
  return isValidEnvValue(import.meta.env.VITE_GOOGLE_MAPS_API_KEY, 10);
}

export function getMapsMapId(): string {
  const raw = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID;
  return isValidEnvValue(raw, 4) ? String(raw).trim() : '';
}

export async function requestFcmToken(): Promise<{
  status: 'enabled' | 'setup_required' | 'denied' | 'unsupported';
  token?: string;
  message: string;
}> {
  if (!isFcmConfigured()) {
    return {
      status: 'setup_required',
      message:
        'Firebase Cloud Messaging setup required: configure VITE_FIREBASE_VAPID_KEY and a firebase-messaging-sw.js service worker to enable browser push notifications. In-app Firestore notifications are active.',
    };
  }
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    !('serviceWorker' in navigator)
  ) {
    return {
      status: 'unsupported',
      message: 'This browser does not support Web Push notifications.',
    };
  }
  try {
    // Verify firebase-messaging-sw.js exists as JavaScript before registering so SPA HTML fallback never triggers a SW MIME error
    const swRes = await fetch('/firebase-messaging-sw.js', { method: 'HEAD' });
    const contentType = swRes.headers.get('content-type') || '';
    if (!swRes.ok || !/javascript/i.test(contentType)) {
      return {
        status: 'setup_required',
        message:
          'Browser push service worker (firebase-messaging-sw.js) is not configured yet. Real-time in-app Firestore notifications remain active.',
      };
    }

    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return {
        status: 'denied',
        message: 'Browser notification permission was not granted.',
      };
    }
    const { getMessaging, getToken, isSupported } = await import('firebase/messaging');
    const supported = await isSupported();
    if (!supported) {
      return {
        status: 'unsupported',
        message: 'Firebase Cloud Messaging is not supported in this browser environment.',
      };
    }
    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY,
    });
    if (!token) {
      return {
        status: 'setup_required',
        message:
          'Unable to retrieve FCM registration token. Ensure firebase-messaging-sw.js is registered.',
      };
    }
    return {
      status: 'enabled',
      token,
      message: 'Push notifications enabled for this browser.',
    };
  } catch (err) {
    return {
      status: 'setup_required',
      message:
        err instanceof Error
          ? `Push notification setup incomplete: ${err.message}`
          : 'Push notification setup incomplete.',
    };
  }
}

let connectionTested = false;
export async function testFirestoreConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration: Firestore client is offline.');
    }
  }
}

/**
 * Verifies real live connectivity to Cloud Firestore by reading the authenticated
 * user's own profile document from the server.
 */
export async function verifyFirestoreReady(uid: string): Promise<boolean> {
  if (!uid) return false;
  try {
    await getDocFromServer(doc(db, 'users', uid));
    return true;
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'unavailable' || code === 'failed-precondition') {
      return false;
    }
    if (err instanceof Error && err.message.toLowerCase().includes('offline')) {
      return false;
    }
    return false;
  }
}
