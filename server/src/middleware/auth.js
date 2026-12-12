import { getAuth, FirebaseSetupError } from '../db/firebase.js';
import { store } from '../db/store.js';

// Reads the Firebase ID token the website sends (Authorization: Bearer <token>) and attaches:
//   req.firebase = { uid, email, emailVerified }   for any valid token
//   req.user     = the app profile (name, role, ...)  only when the email is verified and the account is active
// It never rejects; routes decide with requireAuth / requireRole.
export async function optionalAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return next();
  try {
    const decoded = await (await getAuth()).verifyIdToken(header.slice(7));
    req.firebase = { uid: decoded.uid, email: String(decoded.email || '').toLowerCase(), emailVerified: Boolean(decoded.email_verified) };
    // Re-read the profile every time so role changes and deactivation take effect immediately.
    const profile = await store.first('users', { uid: decoded.uid });
    if (profile && profile.active) {
      if (req.firebase.emailVerified) req.user = profile;
      else req.unverified = true;
    }
  } catch (err) {
    if (err instanceof FirebaseSetupError) return next(err);
    /* invalid or expired token: treat as anonymous */
  }
  next();
}

const unverified = (res) =>
  res.status(403).json({ error: 'Please verify your email address first. Check your inbox for the link we sent.', needsVerification: true });

export function requireAuth(req, res, next) {
  if (!req.user) return req.unverified ? unverified(res) : res.status(401).json({ error: 'Please sign in.' });
  next();
}

export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return req.unverified ? unverified(res) : res.status(401).json({ error: 'Please sign in.' });
  if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'You do not have permission to do that.' });
  next();
};

// Wraps async route handlers so rejected promises reach the error middleware.
export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
