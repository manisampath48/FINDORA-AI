import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  testFirestoreConnection,
} from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';
import type { UserProfile } from '../types/findora';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  signingIn: boolean;
  authError: string | null;
  isHubStaff: boolean;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  clearAuthError: () => void;
  saveFcmToken: (token: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function formatAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing Google authentication. You can try again anytime.';
    case 'auth/cancelled-popup-request':
      return 'A previous sign-in window is already open. Please complete or close it first.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to Google sign-in. Check your connection and retry.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Firebase Google Authentication. Add it in the Firebase Console.';
    default:
      return err instanceof Error
        ? err.message
        : 'Unable to complete Google sign-in. Please retry.';
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    void testFirestoreConnection();

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);

      if (!firebaseUser) {
        setProfile(null);
        setAuthReady(true);
        return;
      }

      const userRef = doc(db, 'users', firebaseUser.uid);
      try {
        const snap = await getDoc(userRef);
        if (snap.exists()) {
          const existing = snap.data() as UserProfile;
          // Reuse existing account cleanly — never create duplicates or mutate role client-side
          const nextName = firebaseUser.displayName || existing.name || 'FINDORA User';
          const nextPhoto = firebaseUser.photoURL || existing.photoURL || '';
          if (existing.name !== nextName || (existing.photoURL || '') !== nextPhoto) {
            await updateDoc(userRef, {
              name: nextName.slice(0, 120),
              photoURL: nextPhoto.slice(0, 512),
              updatedAt: serverTimestamp(),
            });
          }
          setProfile({ ...existing, name: nextName, photoURL: nextPhoto });
        } else {
          // First sign-in creates profile with standard 'user' role (hubStaff can only be elevated server-side/admin)
          const initialProfile: UserProfile = {
            id: firebaseUser.uid,
            name: (
              firebaseUser.displayName ||
              firebaseUser.email?.split('@')[0] ||
              'FINDORA User'
            ).slice(0, 120),
            email: (firebaseUser.email || '').slice(0, 254),
            photoURL: (firebaseUser.photoURL || '').slice(0, 512),
            role: 'user',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          await setDoc(userRef, {
            id: initialProfile.id,
            name: initialProfile.name,
            email: initialProfile.email,
            photoURL: initialProfile.photoURL,
            role: 'user',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setProfile(initialProfile);
        }
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`);
        } catch (wrapped) {
          setAuthError(
            wrapped instanceof Error
              ? 'Could not load or initialize your user profile in Firestore.'
              : 'Profile sync failed.'
          );
        }
      } finally {
        setAuthReady(true);
      }
    });

    return unsubscribe;
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(formatAuthError(err));
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    try {
      await signOut(auth);
      setProfile(null);
    } catch (err) {
      setAuthError(formatAuthError(err));
    }
  }, []);

  const saveFcmToken = useCallback(
    async (token: string) => {
      if (!user) return;
      const userRef = doc(db, 'users', user.uid);
      try {
        await updateDoc(userRef, {
          fcmToken: token.slice(0, 512),
          updatedAt: serverTimestamp(),
        });
        setProfile((prev) => (prev ? { ...prev, fcmToken: token } : prev));
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    },
    [user]
  );

  const isHubStaff = Boolean(
    profile?.role === 'hubStaff' ||
    (user?.email &&
      user.emailVerified &&
      user.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase())
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        signingIn,
        authError,
        isHubStaff,
        signInWithGoogle,
        signOutUser,
        clearAuthError: () => setAuthError(null),
        saveFcmToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
