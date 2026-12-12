import { Router } from 'express';
import { getAuth } from '../db/firebase.js';
import { store, newestFirst } from '../db/store.js';
import { requireRole, wrap } from '../middleware/auth.js';
import { HttpError, email, id, oneOf, password, str } from '../validate.js';
import { publicUser } from './auth.js';

const router = Router();
router.use(requireRole('admin'));

const ROLES = ['user', 'partner', 'admin'];
const adminView = (u, deviceCount) => ({ ...publicUser(u), active: u.active, created_at: u.created_at, ...(deviceCount === undefined ? {} : { device_count: deviceCount }) });

router.get('/users', wrap(async (_req, res) => {
  const [users, devices] = await Promise.all([store.all('users'), store.all('devices')]);
  const counts = new Map();
  for (const d of devices) counts.set(d.user_id, (counts.get(d.user_id) || 0) + 1);
  res.json(users.sort(newestFirst()).map((u) => adminView(u, counts.get(u.id) || 0)));
}));

// Creates a Firebase account that is already verified (the admin chooses a temporary password) plus its profile.
router.post('/users', wrap(async (req, res) => {
  const name = str(req.body.name, 'Name', { max: 100 });
  const mail = email(req.body.email);
  const pass = password(req.body.password);
  const role = oneOf(req.body.role, 'Role', ROLES);
  if (await store.first('users', { email: mail })) throw new HttpError(409, 'That value is already in use.');
  let fb;
  try {
    fb = await (await getAuth()).createUser({ email: mail, password: pass, displayName: name, emailVerified: true });
  } catch (err) {
    if (err.code === 'auth/email-already-exists') throw new HttpError(409, 'That value is already in use.');
    if (err.code === 'auth/invalid-password') throw new HttpError(400, 'Password must be at least 8 characters.');
    throw err;
  }
  const user = await store.insert('users', { uid: fb.uid, name, email: mail, role, active: true });
  res.status(201).json(adminView(user));
}));

// Protect against locking everyone out: the last active admin can't be demoted or deactivated.
async function assertNotLastAdmin(userId, willStillBeActiveAdmin) {
  if (willStillBeActiveAdmin) return;
  const others = (await store.find('users', { role: 'admin' })).filter((u) => u.active && u.id !== userId);
  if (others.length === 0) throw new HttpError(409, 'There must be at least one active administrator.');
}

router.put('/users/:id', wrap(async (req, res) => {
  const uid = id(req.params.id);
  const u = await store.get('users', uid);
  if (!u) throw new HttpError(404, 'User not found.');

  const role = oneOf(req.body.role ?? u.role, 'Role', ROLES);
  const active = req.body.active === undefined ? u.active : Boolean(req.body.active);
  const name = str(req.body.name ?? u.name, 'Name', { max: 100 });
  if (u.role === 'admin') await assertNotLastAdmin(uid, role === 'admin' && active);

  const updated = await store.update('users', uid, { name, role, active });
  // Also block (or unblock) the Firebase account so a deactivated person cannot sign in at all.
  try { await (await getAuth()).updateUser(u.uid, { disabled: !active }); } catch { /* profile check still blocks them */ }
  res.json(adminView(updated));
}));

router.delete('/users/:id', wrap(async (req, res) => {
  const uid = id(req.params.id);
  if (uid === req.user.id) throw new HttpError(409, 'You cannot delete your own account.');
  const u = await store.get('users', uid);
  if (!u) throw new HttpError(404, 'User not found.');
  if (u.role === 'admin') await assertNotLastAdmin(uid, false);
  if (await store.first('devices', { user_id: uid })) {
    throw new HttpError(409, 'This user has devices on record. Deactivate the account instead of deleting it.');
  }
  await store.remove('users', uid);
  try { await (await getAuth()).deleteUser(u.uid); } catch { /* already gone */ }
  res.status(204).end();
}));

// Locations that users have reported as wrong or out of date.
router.get('/reports', wrap(async (_req, res) => {
  const rows = (await store.find('service_locations', { reported: true })).sort(newestFirst('updated_at'));
  res.json(rows.map((l) => ({ id: l.id, name: l.name, type: l.type, city: l.city, report_note: l.report_note, verified: l.verified })));
}));

router.post('/reports/:id/dismiss', wrap(async (req, res) => {
  const updated = await store.update('service_locations', id(req.params.id), { reported: false, report_note: '' }, { touch: false });
  if (!updated) throw new HttpError(404, 'Location not found.');
  res.json({ ok: true });
}));

export default router;
