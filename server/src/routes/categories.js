import { Router } from 'express';
import { store, byText } from '../db/store.js';
import { requireRole, wrap } from '../middleware/auth.js';
import { HttpError, id, numberIn, str } from '../validate.js';

const router = Router();

// Public: the client needs categories for the device form and map filters.
router.get('/', wrap(async (req, res) => {
  const all = req.query.all === '1' && req.user?.role === 'admin';
  const rows = await store.all('device_categories');
  res.json(rows.filter((c) => all || c.active).sort(byText('label')));
}));

const parse = (b) => ({
  key: str(b.key, 'Key', { max: 40 }).toLowerCase().replace(/[^a-z0-9_]/g, '_'),
  label: str(b.label, 'Label', { max: 100 }),
  has_battery: b.has_battery !== false,
  stores_data: b.stores_data !== false,
  typical_lifespan_years: Math.round(numberIn(b.typical_lifespan_years, 'Lifespan', 1, 30)),
  active: b.active !== false,
});

async function assertKeyFree(key, exceptId) {
  const clash = await store.first('device_categories', { key });
  if (clash && clash.id !== exceptId) throw new HttpError(409, 'That value is already in use.');
}

router.post('/', requireRole('admin'), wrap(async (req, res) => {
  const c = parse(req.body);
  await assertKeyFree(c.key);
  res.status(201).json(await store.insert('device_categories', c));
}));

router.put('/:id', requireRole('admin'), wrap(async (req, res) => {
  const cid = id(req.params.id);
  const c = parse(req.body);
  await assertKeyFree(c.key, cid);
  const updated = await store.update('device_categories', cid, c);
  if (!updated) throw new HttpError(404, 'Category not found.');
  res.json(updated);
}));

router.delete('/:id', requireRole('admin'), wrap(async (req, res) => {
  const cid = id(req.params.id);
  if (!(await store.get('device_categories', cid))) throw new HttpError(404, 'Category not found.');
  if (await store.first('devices', { category_id: cid })) {
    throw new HttpError(409, 'Devices use this category, so it cannot be deleted. Deactivate it instead.');
  }
  await store.remove('device_categories', cid);
  res.status(204).end();
}));

export default router;
