import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthenticatedUser;
  }
}

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL(
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
  )
);

function loadFirebaseProjectId(): string | null {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return typeof parsed.projectId === 'string' && parsed.projectId.length > 0
      ? parsed.projectId
      : null;
  } catch {
    return null;
  }
}

export type FirebaseTokenVerifier = (
  token: string,
  expectedProjectId: string
) => Promise<{
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
}>;

const defaultVerifyToken: FirebaseTokenVerifier = async (token, expectedProjectId) => {
  const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
    issuer: `https://securetoken.google.com/${expectedProjectId}`,
    audience: expectedProjectId,
  });
  return payload;
};

export function createFirebaseAuthMiddleware(options?: {
  projectId?: string | null;
  verifyToken?: FirebaseTokenVerifier;
}) {
  const resolvedProjectId =
    options && 'projectId' in options ? options.projectId : loadFirebaseProjectId();
  const verify = options?.verifyToken ?? defaultVerifyToken;

  return async function firebaseAuthMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (!resolvedProjectId) {
      res.status(503).json({
        error: 'FIREBASE_SETUP_REQUIRED',
        message: 'Firebase configuration is missing on the server.',
      });
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Authentication required. Please sign in with Google.',
      });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token || token.length > 8192) {
      res.status(401).json({
        error: 'INVALID_TOKEN',
        message: 'Invalid authentication token.',
      });
      return;
    }

    try {
      const payload = await verify(token, resolvedProjectId);

      const uid = typeof payload.sub === 'string' ? payload.sub : '';
      const email = typeof payload.email === 'string' ? payload.email : '';
      const emailVerified = payload.email_verified === true;
      const name = typeof payload.name === 'string' ? payload.name : email.split('@')[0] || 'User';

      if (!uid || !emailVerified) {
        res.status(403).json({
          error: 'EMAIL_NOT_VERIFIED',
          message: 'A verified Google account is required to access this endpoint.',
        });
        return;
      }

      req.user = { uid, email, emailVerified, name };
      next();
    } catch {
      res.status(401).json({
        error: 'TOKEN_VERIFICATION_FAILED',
        message: 'Your session token expired or is invalid. Please sign in again.',
      });
    }
  };
}

export const requireFirebaseAuth = createFirebaseAuthMiddleware();
