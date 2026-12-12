import { Router } from 'express';
import { store } from '../db/store.js';
import { wrap } from '../middleware/auth.js';
import { HttpError, oneOf, str } from '../validate.js';

// Sign-up, passwords and the email verification link are handled by Firebase Authentication in the browser.
// The server's job is to keep each person's profile (name and role) and to refuse people who have not verified.
const router = Router();

export const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role });

function needFirebaseLogin(req) {
  if (!req.firebase) throw new HttpError(401, 'Please sign in.');
}

// Called right after sign-up. Works before the email is verified (the person just cannot use the app until then).
router.post('/profile', wrap(async (req, res) => {
  needFirebaseLogin(req);
  const name = str(req.body.name, 'Name', { max: 100 });
  // Self-registration may only create user or partner accounts. Admins are created via seed or by another admin.
  const role = oneOf(req.body.role, 'Role', ['user', 'partner']);
  if (!req.firebase.email) throw new HttpError(400, 'This account has no email address.');
  if (await store.first('users', { uid: req.firebase.uid })) throw new HttpError(409, 'This account already has a profile.');
  if (await store.first('users', { email: req.firebase.email })) throw new HttpError(409, 'That value is already in use.');
  const user = await store.insert('users', { uid: req.firebase.uid, name, email: req.firebase.email, role, active: true });
  res.status(201).json({ user: publicUser(user), emailVerified: req.firebase.emailVerified });
}));

router.get('/me', wrap(async (req, res) => {
  needFirebaseLogin(req);
  if (!req.firebase.emailVerified) {
    return res.status(403).json({ error: 'Please verify your email address first. Check your inbox for the link we sent.', needsVerification: true });
  }
  const profile = await store.first('users', { uid: req.firebase.uid });
  if (!profile) return res.status(404).json({ error: 'Your profile is not set up yet.', needsProfile: true });
  if (!profile.active) return res.status(403).json({ error: 'This account has been deactivated. Ask an administrator.' });
  res.json({ user: publicUser(profile) });
}));

export default router;
