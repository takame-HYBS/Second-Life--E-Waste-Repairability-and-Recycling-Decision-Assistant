import { Router } from 'express';
import { store, newestFirst } from '../db/store.js';
import { requireAuth, wrap } from '../middleware/auth.js';
import { HttpError, id, oneOf, str } from '../validate.js';
import { loadDevice, syncDeviceStatus } from '../services/devices.js';

export const ACTIONS = ['repair', 'reuse', 'donate', 'parts_recovery', 'recycle'];
const STATUSES = ['planned', 'in_progress', 'completed', 'cancelled'];

export const forDevice = Router({ mergeParams: true });
export const standalone = Router();
forDevice.use(requireAuth);
standalone.use(requireAuth);

const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in the server's local time

function parseDate(v, status) {
  if (v === undefined || v === null || v === '') return status === 'completed' ? today() : null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) {
    throw new HttpError(400, 'Date must look like YYYY-MM-DD.');
  }
  return v;
}

// An assessment or location, if given, must be usable by this user.
async function checkRefs(device, body) {
  let assessmentId = null;
  let locationId = null;
  if (body.assessment_id) {
    assessmentId = Number(body.assessment_id);
    const a = await store.get('assessments', assessmentId);
    if (!a || a.device_id !== device.id) throw new HttpError(400, 'That assessment does not belong to this device.');
  }
  if (body.location_id) {
    locationId = Number(body.location_id);
    if (!(await store.get('service_locations', locationId))) throw new HttpError(400, 'That location does not exist.');
  }
  return { assessmentId, locationId };
}

forDevice.post('/:id/actions', wrap(async (req, res) => {
  const device = await loadDevice(req, id(req.params.id));
  const action = oneOf(req.body.action, 'Action', ACTIONS);
  const status = oneOf(req.body.status || 'planned', 'Status', STATUSES);
  const { assessmentId, locationId } = await checkRefs(device, req.body);
  const created = await store.insert('device_actions', {
    device_id: device.id, assessment_id: assessmentId, user_id: device.user_id, location_id: locationId,
    action, status, action_date: parseDate(req.body.action_date, status),
    notes: str(req.body.notes, 'Notes', { max: 1000, optional: true }),
  });
  await syncDeviceStatus(device.id);
  res.status(201).json(created);
}));

standalone.get('/', wrap(async (req, res) => {
  const all = req.query.all === '1' && req.user.role === 'admin';
  const [actions, devices, locations] = await Promise.all([
    all ? store.all('device_actions') : store.find('device_actions', { user_id: req.user.id }),
    store.all('devices'),
    store.all('service_locations'),
  ]);
  const dev = new Map(devices.map((d) => [d.id, d]));
  const loc = new Map(locations.map((l) => [l.id, l]));
  res.json(
    actions
      .filter((a) => dev.has(a.device_id))
      .map((a) => ({ ...a, brand: dev.get(a.device_id).brand, model: dev.get(a.device_id).model, location_name: loc.get(a.location_id)?.name ?? null }))
      .sort(newestFirst('updated_at'))
  );
}));

async function loadAction(req, actionId) {
  const a = await store.get('device_actions', actionId);
  if (!a || (a.user_id !== req.user.id && req.user.role !== 'admin')) throw new HttpError(404, 'Action not found.');
  return a;
}

standalone.put('/:id', wrap(async (req, res) => {
  const current = await loadAction(req, id(req.params.id));
  const isAdmin = req.user.role === 'admin';
  const device = await loadDevice(req, current.device_id);
  const notes = str(req.body.notes ?? current.notes, 'Notes', { max: 1000, optional: true });

  // Accountability: a completed action is a record. Owners may only add notes to it; admins may correct it.
  if (current.status === 'completed' && !isAdmin) {
    return res.json(await store.update('device_actions', current.id, { notes }));
  }

  const action = oneOf(req.body.action ?? current.action, 'Action', ACTIONS);
  const status = oneOf(req.body.status ?? current.status, 'Status', STATUSES);
  const { assessmentId, locationId } = await checkRefs(device, {
    assessment_id: req.body.assessment_id ?? current.assessment_id,
    location_id: req.body.location_id ?? current.location_id,
  });
  const date = parseDate(req.body.action_date ?? current.action_date, status);
  const updated = await store.update('device_actions', current.id, {
    action, status, assessment_id: assessmentId, location_id: locationId, action_date: date, notes,
  });
  await syncDeviceStatus(current.device_id);
  res.json(updated);
}));

standalone.delete('/:id', wrap(async (req, res) => {
  const current = await loadAction(req, id(req.params.id));
  if (current.status === 'completed' && req.user.role !== 'admin') {
    throw new HttpError(409, 'Completed actions are kept for the impact record. Add a note instead, or ask an administrator.');
  }
  await store.remove('device_actions', current.id);
  await syncDeviceStatus(current.device_id);
  res.status(204).end();
}));
