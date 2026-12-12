import { Router } from 'express';
import { store, newestFirst } from '../db/store.js';
import { requireAuth, wrap } from '../middleware/auth.js';
import { HttpError, id, numberIn, oneOf, str } from '../validate.js';
import { CONDITIONS, decorateDevices, loadDevice, deleteDeviceCascade } from '../services/devices.js';

const router = Router();
router.use(requireAuth);

// Required: type, brand, age, condition. Optional: model, description.
async function parseDevice(body) {
  const category_id = Number(body.category_id);
  const cat = await store.get('device_categories', category_id);
  if (!cat || !cat.active) throw new HttpError(400, 'Choose a valid device category.');
  return {
    category_id,
    brand: str(body.brand, 'Brand', { max: 80 }),
    model: str(body.model, 'Model', { max: 120, optional: true }),
    age_years: numberIn(body.age_years, 'Age (years)', 0, 60),
    condition: oneOf(body.condition, 'Condition', CONDITIONS),
    description: str(body.description, 'Description', { max: 1000, optional: true }),
  };
}

router.get('/', wrap(async (req, res) => {
  const all = req.query.all === '1' && req.user.role === 'admin';
  const devices = all ? await store.all('devices') : await store.find('devices', { user_id: req.user.id });
  res.json((await decorateDevices(devices)).sort(newestFirst('updated_at')));
}));

router.post('/', wrap(async (req, res) => {
  const d = await parseDevice(req.body);
  const created = await store.insert('devices', { user_id: req.user.id, ...d, status: 'registered' });
  res.status(201).json(await loadDevice(req, created.id));
}));

router.get('/:id', wrap(async (req, res) => {
  const device = await loadDevice(req, id(req.params.id));
  const [assessments, actions, locations] = await Promise.all([
    store.find('assessments', { device_id: device.id }),
    store.find('device_actions', { device_id: device.id }),
    store.all('service_locations'),
  ]);
  const locName = new Map(locations.map((l) => [l.id, l.name]));
  res.json({
    ...device,
    assessments: assessments.sort(newestFirst()).map((a) => ({
      id: a.id, method: a.method, result_action: a.result_action, confidence: a.confidence,
      created_at: a.created_at, has_photo: Boolean(a.photo_path),
    })),
    actions: actions.sort(newestFirst()).map((a) => ({ ...a, location_name: locName.get(a.location_id) ?? null })),
  });
}));

router.put('/:id', wrap(async (req, res) => {
  const device = await loadDevice(req, id(req.params.id));
  if (device.status === 'completed' && req.user.role !== 'admin') {
    throw new HttpError(409, 'This device already has a completed action, so its record is locked. Register a new device instead.');
  }
  const d = await parseDevice(req.body);
  await store.update('devices', device.id, d);
  res.json(await loadDevice(req, device.id));
}));

router.delete('/:id', wrap(async (req, res) => {
  const device = await loadDevice(req, id(req.params.id));
  // Accountability: completed actions are part of the impact record, so only an admin may remove them.
  if (device.status === 'completed' && req.user.role !== 'admin') {
    throw new HttpError(409, 'This device has a completed action recorded and is kept for the impact record. Ask an administrator if it must be removed.');
  }
  await deleteDeviceCascade(device.id);
  res.status(204).end();
}));

export default router;
