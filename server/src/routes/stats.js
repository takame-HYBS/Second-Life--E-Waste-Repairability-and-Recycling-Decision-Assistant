import { Router } from 'express';
import { store } from '../db/store.js';
import { requireAuth, wrap } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

// First day of the month 11 months ago (UTC), as YYYY-MM-DD: the dashboard shows the last 12 months.
function windowStart() {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - 11, 1)).toISOString().slice(0, 10);
}

// Impact summary. Counts only COMPLETED actions so the numbers reflect what actually happened.
router.get('/', wrap(async (req, res) => {
  const scope = req.query.scope === 'all' && req.user.role === 'admin' ? 'all' : 'mine';
  const filter = scope === 'all' ? {} : { user_id: req.user.id };
  const [allActions, devices, categories] = await Promise.all([
    store.find('device_actions', filter),
    store.find('devices', filter),
    store.all('device_categories'),
  ]);
  const done = allActions.filter((a) => a.status === 'completed');
  const catLabel = new Map(categories.map((c) => [c.id, c.label]));
  const deviceById = new Map(devices.map((d) => [d.id, d]));

  const actions = { repair: 0, reuse: 0, donate: 0, parts_recovery: 0, recycle: 0 };
  for (const a of done) actions[a.action] = (actions[a.action] || 0) + 1;

  const deviceStatus = { registered: 0, assessed: 0, in_progress: 0, completed: 0 };
  for (const d of devices) deviceStatus[d.status] = (deviceStatus[d.status] || 0) + 1;

  const byCat = new Map();
  for (const a of done) {
    const label = catLabel.get(deviceById.get(a.device_id)?.category_id);
    if (label) byCat.set(label, (byCat.get(label) || 0) + 1);
  }
  const byCategory = [...byCat].map(([category, count]) => ({ category, count })).sort((x, y) => y.count - x.count);

  const start = windowStart();
  const months = new Map();
  for (const a of done) {
    const day = a.action_date || String(a.updated_at).slice(0, 10);
    if (day >= start) months.set(day.slice(0, 7), (months.get(day.slice(0, 7)) || 0) + 1);
  }
  const monthly = [...months].map(([month, count]) => ({ month, count })).sort((x, y) => x.month.localeCompare(y.month));

  const completed = Object.values(actions).reduce((a, b) => a + b, 0);
  res.json({
    scope,
    totalDevices: Object.values(deviceStatus).reduce((a, b) => a + b, 0),
    completed,
    // "Kept in use" = repaired, reused, donated or parts recovered (i.e. not sent straight to recycling).
    keptInUse: completed - actions.recycle,
    actions,
    deviceStatus,
    byCategory,
    monthly,
  });
}));

export default router;
