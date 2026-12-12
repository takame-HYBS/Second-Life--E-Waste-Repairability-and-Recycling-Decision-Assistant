import { createContext, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword, onAuthStateChanged, sendEmailVerification, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut, updateProfile,
} from 'firebase/auth';
import { auth, firebaseConfigured, friendlyError } from './firebase.js';
import { api, setTokenProvider } from './api.js';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

// If saving the profile fails right after sign-up (for example the connection drops), the chosen name and role are
// remembered here and saved the next time the person signs in.
const PENDING_KEY = 'pendingProfile';
const remember = (v) => { try { localStorage.setItem(PENDING_KEY, JSON.stringify(v)); } catch { /* ignore */ } };
const recall = (email) => {
  try {
    const v = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
    return v && v.email === email ? v : null;
  } catch { return null; }
};
const forget = () => { try { localStorage.removeItem(PENDING_KEY); } catch { /* ignore */ } };

// Loads the app profile (name and role) for a signed-in Firebase user. Returns null while the email is unverified.
async function fetchProfile(fbUser) {
  if (!fbUser.emailVerified) return null;
  const tryMe = async () => (await api.get('/auth/me')).user;
  try {
    return await tryMe();
  } catch (err) {
    if (err.data?.needsVerification) {            // the token is older than the verification: get a fresh one
      await fbUser.getIdToken(true);
      return tryMe();
    }
    if (err.data?.needsProfile) {                 // first sign-in after an interrupted sign-up
      const saved = recall(fbUser.email);
      const body = { name: saved?.name || fbUser.displayName || fbUser.email.split('@')[0], role: saved?.role || 'user' };
      const created = await api.post('/auth/profile', body);
      forget();
      return created.user;
    }
    throw err;
  }
}

export function AuthProvider({ children }) {
  const [fbUser, setFbUser] = useState(null);
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(!firebaseConfigured);

  useEffect(() => {
    if (!firebaseConfigured) return undefined;
    setTokenProvider(async () => (auth.currentUser ? auth.currentUser.getIdToken() : null));
    return onAuthStateChanged(auth, async (u) => {
      setFbUser(u);
      try {
        setUser(u ? await fetchProfile(u) : null);
      } catch {
        setUser(null);
      }
      setReady(true);
    });
  }, []);

  const wrap = async (fn) => {
    try { return await fn(); } catch (err) { throw friendlyError(err); }
  };

  const value = {
    user,
    ready,
    configured: firebaseConfigured,
    // An account that exists in Firebase but has not clicked the verification link yet.
    pendingEmail: fbUser && !fbUser.emailVerified ? fbUser.email : null,

    // Creates the Firebase account, saves the profile, and emails the verification link.
    register: ({ name, email, password, role }) => wrap(async () => {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: name });
      remember({ email: cred.user.email, name, role });
      try {
        await api.post('/auth/profile', { name, role });
        forget();
      } catch { /* saved on first sign-in instead */ }
      try { await sendEmailVerification(cred.user); } catch { /* the verify page lets them resend */ }
      setFbUser(auth.currentUser);
      return { verificationRequired: true, email: cred.user.email };
    }),

    // Returns the profile, or { needsVerification: true } if the email is not verified yet.
    login: (email, password) => wrap(async () => {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      if (!cred.user.emailVerified) {
        setFbUser(cred.user);
        return { needsVerification: true, email: cred.user.email };
      }
      try {
        const profile = await fetchProfile(cred.user);
        setUser(profile);
        return profile;
      } catch (err) {
        await signOut(auth);
        throw err;                                   // for example: the account was deactivated by an administrator
      }
    }),

    // Called from the verify page: checks with Firebase whether the link was clicked.
    checkVerified: () => wrap(async () => {
      const u = auth.currentUser;
      if (!u) return null;
      await u.reload();
      if (!u.emailVerified) return null;
      await u.getIdToken(true);                      // refresh so the token says "verified"
      const profile = await fetchProfile(u);
      setFbUser(auth.currentUser);
      setUser(profile);
      return profile;
    }),

    resendVerification: () => wrap(async () => {
      if (!auth.currentUser) throw new Error('Please sign in first.');
      await sendEmailVerification(auth.currentUser);
    }),

    resetPassword: (email) => wrap(() => sendPasswordResetEmail(auth, email)),

    logout: () => { if (auth) signOut(auth); setUser(null); setFbUser(null); },
  };
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
