// Firebase Authentication in the browser: creates accounts, signs people in and sends the verification email.
// The values come from client/.env (see FIREBASE_SETUP.md). They are public identifiers, not secrets.
import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';

const cfg = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const firebaseConfigured = Boolean(cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);
export const auth = firebaseConfigured ? getAuth(initializeApp(cfg)) : null;

const MESSAGES = {
  'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
  'auth/invalid-credential': 'Invalid email or password.',
  'auth/invalid-login-credentials': 'Invalid email or password.',
  'auth/wrong-password': 'Invalid email or password.',
  'auth/user-not-found': 'Invalid email or password.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/weak-password': 'Password must be at least 8 characters.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
  'auth/network-request-failed': 'Could not reach Firebase. Check your internet connection.',
  'auth/user-disabled': 'This account has been deactivated. Ask an administrator.',
  'auth/operation-not-allowed': 'Email and password sign-in is not turned on in Firebase. See FIREBASE_SETUP.md.',
};

// Turns Firebase's error codes into messages a person can act on.
export function friendlyError(err) {
  if (err?.code && MESSAGES[err.code]) return new Error(MESSAGES[err.code]);
  if (err?.code?.startsWith('auth/')) return new Error('Something went wrong with sign-in. Please try again.');
  return err instanceof Error ? err : new Error('Something went wrong. Try again.');
}
