import { Router } from 'express';
import { store, nowIso, byText } from '../db/store.js';
import { requireRole, wrap } from '../middleware/auth.js';
import { HttpError, id, numberIn, oneOf, str, stringArray, url } from '../validate.js';

const router = Router();
const TYPES = ['repair', 'donation', 'recycling'];

// Required: name, kind of place, services, address, city, latitude, longitude.
// Optional: devices accepted (none ticked = all), phone, opening hours, website.
function parse(b) {
  return {
    name: str(b.name, 'Name', { max: 150 }),
    type: oneOf(b.type, 'Type', TYPES),
    services: str(b.services, 'Services', { max: 500 }),
    accepted_categories: stringArray(b.accepted_categories, 'Accepted categories'),
    address: str(b.address, 'Address', { max: 300 }),
    city: str(b.city, 'City', { max: 100 }),
    lat: numberIn(b.lat, 'Latitude', -90, 90),
    lng: numberIn(b.lng, 'Longitude', -180, 180),
    phone: str(b.phone, 'Phone', { max: 40, optional: true }),
    website: url(b.website, 'Website'),
    hours: str(b.hours, 'Hours', { max: 200, optional: true }),
  };
}

const PUBLIC_FIELDS = ['id', 'name', 'type', 'services', 'accepted_categories', 'address', 'city', 'lat', 'lng', 'phone', 'website', 'hours', 'verified', 'verified_at', 'updated_at'];
const pick = (l, fields) => Object.fromEntries(fields.map((f) => [f, l[f] ?? null]));
const has = (text, needle) => String(text || '').toLowerCase().includes(needle);

// Public browse. Visitors see only verified, un-reported listings; admins see everything and a partner can
// list their own (including unverified) with ?mine=1.
router.get('/', wrap(async (req, res) => {
  const type = req.query.type ? oneOf(req.query.type, 'type', TYPES) : null;
  const category = req.query.category ? String(req.query.category).slice(0, 50) : null;
  const q = req.query.q ? String(req.query.q).slice(0, 80).toLowerCase() : null;
  const u = req.user;
  const isAdmin = u?.role === 'admin';
  const mine = req.query.mine === '1' && u?.role === 'partner';

  let rows = await store.all('service_locations');
  if (type) rows = rows.filter((l) => l.type === type);
  if (category) rows = rows.filter((l) => !l.accepted_categories?.length || l.accepted_categories.includes(category));
  if (q) rows = rows.filter((l) => has(l.name, q) || has(l.city, q) || has(l.address, q));
  if (mine) rows = rows.filter((l) => l.owner_id === u.id);
  else if (!isAdmin) rows = rows.filter((l) => l.verified && !l.reported);

  const fields = isAdmin || mine ? [...PUBLIC_FIELDS, 'reported', 'report_note', 'owner_id'] : PUBLIC_FIELDS;
  res.json(rows.sort(byText('name')).map((l) => pick(l, fields)));
}));

router.get('/:id', wrap(async (req, res) => {
  const l = await store.get('service_locations', id(req.params.id));
  const canSeeAll = req.user?.role === 'admin' || (l && req.user && l.owner_id === req.user.id);
  if (!l || (!canSeeAll && (!l.verified || l.reported))) throw new HttpError(404, 'Location not found.');
  res.json(pick(l, [...PUBLIC_FIELDS, 'reported', 'owner_id']));
}));

// Partners and admins create locations. Partner listings start unverified until an admin approves them.
router.post('/', requireRole('partner', 'admin'), wrap(async (req, res) => {
  const l = parse(req.body);
  const isAdmin = req.user.role === 'admin';
  res.status(201).json(await store.insert('service_locations', {
    owner_id: req.user.id, ...l, verified: isAdmin, verified_at: isAdmin ? nowIso() : null, reported: false, report_note: '',
  }));
}));

async function loadEditable(req) {
  const l = await store.get('service_locations', id(req.params.id));
  if (!l) throw new HttpError(404, 'Location not found.');
  if (req.user.role !== 'admin' && l.owner_id !== req.user.id) throw new HttpError(403, 'You can only edit your own locations.');
  return l;
}

router.put('/:id', requireRole('partner', 'admin'), wrap(async (req, res) => {
  const current = await loadEditable(req);
  const l = parse(req.body);
  // A partner edit puts the listing back into review so unverified details never carry a "verified" badge.
  const isAdmin = req.user.role === 'admin';
  res.json(await store.update('service_locations', current.id, {
    ...l,
    verified: isAdmin ? current.verified : false,
    verified_at: isAdmin ? current.verified_at : null,
  }));
}));

router.delete('/:id', requireRole('partner', 'admin'), wrap(async (req, res) => {
  const current = await loadEditable(req);
  // History is kept, but without a dangling reference to the deleted place.
  const linked = await store.find('device_actions', { location_id: current.id });
  await Promise.all(linked.map((a) => store.update('device_actions', a.id, { location_id: null })));
  await store.remove('service_locations', current.id);
  res.status(204).end();
}));

// Admin: verify / unverify.
router.post('/:id/verify', requireRole('admin'), wrap(async (req, res) => {
  const current = await store.get('service_locations', id(req.params.id));
  if (!current) throw new HttpError(404, 'Location not found.');
  const verified = req.body.verified !== false;
  res.json(await store.update('service_locations', current.id, {
    verified, verified_at: verified ? nowIso() : null, reported: verified ? false : current.reported,
  }));
}));

// Any signed-in user can report outdated or wrong information; admins review it.
router.post('/:id/report', wrap(async (req, res) => {
  if (!req.user) throw new HttpError(401, 'Please sign in to report a problem.');
  const note = str(req.body.note, 'Note', { max: 500 });
  const updated = await store.update('service_locations', id(req.params.id), { reported: true, report_note: note }, { touch: false });
  if (!updated) throw new HttpError(404, 'Location not found.');
  res.status(202).json({ ok: true });
}));

export default router;
