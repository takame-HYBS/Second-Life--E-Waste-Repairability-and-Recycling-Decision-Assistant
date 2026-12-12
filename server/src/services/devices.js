import { store } from '../db/store.js';
import { HttpError } from '../validate.js';
import { removePhotoFile } from './photos.js';

export const CONDITIONS = ['working', 'minor_issues', 'major_issues', 'not_working'];

// Adds the category and owner details the website shows next to each device.
export async function decorateDevices(devices) {
  const [cats, users] = await Promise.all([store.all('device_categories'), store.all('users')]);
  const catById = new Map(cats.map((c) => [c.id, c]));
  const userById = new Map(users.map((u) => [u.id, u]));
  return devices.map((d) => {
    const c = catById.get(d.category_id) || {};
    return {
      ...d,
      category_key: c.key,
      category_label: c.label,
      typical_lifespan_years: c.typical_lifespan_years,
      owner_name: userById.get(d.user_id)?.name,
    };
  });
}

// Returns the device if the caller owns it (or is admin). Otherwise 404, so IDs of others' devices aren't revealed.
export async function loadDevice(req, deviceId) {
  const device = await store.get('devices', deviceId);
  if (!device || (device.user_id !== req.user.id && req.user.role !== 'admin')) {
    throw new HttpError(404, 'Device not found.');
  }
  return (await decorateDevices([device]))[0];
}

// Device status is derived from its assessments and actions, never set directly by clients.
export async function syncDeviceStatus(deviceId) {
  const [actions, assessments] = await Promise.all([
    store.find('device_actions', { device_id: deviceId }),
    store.find('assessments', { device_id: deviceId }),
  ]);
  let status = 'registered';
  if (actions.some((a) => a.status === 'completed')) status = 'completed';
  else if (actions.some((a) => a.status === 'planned' || a.status === 'in_progress')) status = 'in_progress';
  else if (assessments.length) status = 'assessed';
  await store.update('devices', deviceId, { status });
}

// Removes an assessment together with what hangs off it (like the old ON DELETE rules).
export async function deleteAssessmentCascade(assessment) {
  const feedback = await store.find('ai_feedback', { assessment_id: assessment.id });
  await Promise.all(feedback.map((f) => store.remove('ai_feedback', f.id)));
  const linked = await store.find('device_actions', { assessment_id: assessment.id });
  await Promise.all(linked.map((a) => store.update('device_actions', a.id, { assessment_id: null })));
  await store.remove('assessments', assessment.id);
  await removePhotoFile(assessment.photo_path);
}

export async function deleteDeviceCascade(deviceId) {
  const assessments = await store.find('assessments', { device_id: deviceId });
  for (const a of assessments) await deleteAssessmentCascade(a);
  const actions = await store.find('device_actions', { device_id: deviceId });
  await Promise.all(actions.map((a) => store.remove('device_actions', a.id)));
  await store.remove('devices', deviceId);
}
