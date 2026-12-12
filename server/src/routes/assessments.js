import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { config } from '../config.js';
import { store } from '../db/store.js';
import { requireAuth, wrap } from '../middleware/auth.js';
import { HttpError, id, oneOf, numberIn, str } from '../validate.js';
import { recommend, ENGINE_VERSION, NEXT_STEPS } from '../engine/recommend.js';
import { predict } from '../ai/model.js';
import { decorateDevices, deleteAssessmentCascade, loadDevice, syncDeviceStatus } from '../services/devices.js';
import { photoFullPath, removePhotoFile, sniffImageType } from '../services/photos.js';

// Two routers: one mounted under /api/devices (create), one under /api/assessments (read/delete).
export const forDevice = Router({ mergeParams: true });
export const standalone = Router();
forDevice.use(requireAuth);
standalone.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
});

const YES_NO = ['yes', 'no'];
const ANSWER_RULES = {
  powers_on: ['yes', 'no', 'sometimes'],
  screen_damage: ['none', 'cracked', 'dead'],
  water_damage: YES_NO,
  battery_swollen: YES_NO,
  battery_health: ['ok', 'poor', 'unknown'],
  has_personal_data: YES_NO,
  software_supported: ['yes', 'no', 'unknown'],
  still_needed: YES_NO,
  cosmetic_only: YES_NO,
};

// Whitelist keys and values: unknown keys are dropped, bad values rejected.
function cleanAnswers(raw) {
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch { throw new HttpError(400, 'Answers must be valid JSON.'); }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out = {};
  for (const [key, allowed] of Object.entries(ANSWER_RULES)) {
    const v = obj[key];
    if (v === undefined || v === null || v === '') continue;
    if (!allowed.includes(v)) throw new HttpError(400, `Invalid answer for ${key}.`);
    out[key] = v;
  }
  const quote = obj.repair_quote;
  if (quote !== undefined && quote !== null && quote !== '') {
    const n = Number(quote);
    if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw new HttpError(400, 'Repair quote must be a positive number.');
    out.repair_quote = n;
  }
  return out;
}

forDevice.post('/:id/assessments', upload.single('photo'), wrap(async (req, res) => {
  const device = await loadDevice(req, id(req.params.id));
  const answers = cleanAnswers(req.body.answers);

  let photoPath = null;
  if (req.file) {
    const type = sniffImageType(req.file.buffer);
    if (!type) throw new HttpError(400, 'Photo must be a JPEG, PNG or WebP image.');
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[type];
    photoPath = `${crypto.randomUUID()}.${ext}`;
    await mkdir(config.uploadDir, { recursive: true });
    await writeFile(photoFullPath(photoPath), req.file.buffer);
  }

  const input = {
    category: device.category_key,
    ageYears: Number(device.age_years),
    condition: device.condition,
    lifespanYears: device.typical_lifespan_years,
    answers,
  };
  const result = recommend(input);   // rule engine: safety guardrail, explanations and second opinion
  const ai = predict(input);         // trained model: the primary decision (null if no model file is present)

  // Who decides: a safety hazard always wins; otherwise the AI model; the rules alone only if no model is available.
  const hazard = result.explanation.some((e) => e.rule === 'safety.swollen_battery');
  let finalAction = result.action;
  let confidence = result.confidence;
  let source = 'rules';
  if (hazard) {
    finalAction = 'recycle'; confidence = 'high'; source = 'safety_override';
  } else if (ai) {
    finalAction = ai.action; confidence = ai.confidenceLevel; source = 'ai';
  }

  let row;
  try {
    row = await store.insert('assessments', {
      device_id: device.id, method: photoPath ? 'photo' : 'questionnaire', answers, photo_path: photoPath,
      result_action: finalAction, confidence, ranking: result.ranking, explanation: result.explanation,
      safety_notes: result.safetyNotes, repair_cost: result.repairCost, repair_cost_source: result.repairCostSource,
      current_value: result.currentValue, engine_version: ENGINE_VERSION,
      ai_action: ai?.action ?? null, ai_confidence: ai?.confidence ?? null, ai_probabilities: ai?.probabilities ?? null,
      ai_factors: ai?.factors ?? null, ai_model_version: ai?.modelVersion ?? null, repair_score: ai?.repairScore ?? null,
      rule_action: result.action, decision_source: source,
    });
  } catch (err) {
    await removePhotoFile(photoPath); // don't leave an orphaned upload behind
    throw err;
  }
  await syncDeviceStatus(device.id);
  res.status(201).json(await loadAssessment(req, row.id));
}));

async function loadAssessmentRow(req, assessmentId) {
  const a = await store.get('assessments', assessmentId);
  const device = a && (await store.get('devices', a.device_id));
  if (!a || !device || (device.user_id !== req.user.id && req.user.role !== 'admin')) throw new HttpError(404, 'Assessment not found.');
  const [d] = await decorateDevices([device]);
  return { ...a, user_id: device.user_id, brand: device.brand, model: device.model, category_key: d.category_key, category_label: d.category_label };
}

async function loadAssessment(req, assessmentId) {
  const a = await loadAssessmentRow(req, assessmentId);
  const {
    photo_path, user_id, ai_action, ai_confidence, ai_probabilities, ai_factors, ai_model_version, repair_score, rule_action,
    decision_source, ...rest
  } = a;
  return {
    ...rest,
    has_photo: Boolean(photo_path),
    decision_source,
    rule_action,
    ai: ai_action ? {
      action: ai_action, confidence: ai_confidence, probabilities: ai_probabilities, factors: ai_factors || [],
      repairScore: repair_score, modelVersion: ai_model_version, agreesWithRules: ai_action === rule_action,
    } : null,
    nextSteps: NEXT_STEPS[a.result_action] || [], // derived from the action, not stored
    disclaimer:
      'This is general guidance based on what you told us, not a diagnosis of the device. A qualified technician should ' +
      'confirm any repair decision, especially for batteries, power supplies, or liquid damage.',
  };
}

standalone.get('/:id', wrap(async (req, res) => {
  res.json(await loadAssessment(req, id(req.params.id)));
}));

// Photos are private: only the owner or an admin can fetch them.
standalone.get('/:id/photo', wrap(async (req, res) => {
  const aid = id(req.params.id);
  const a = await loadAssessmentRow(req, aid); // permission check
  if (!a.photo_path) throw new HttpError(404, 'No photo for this assessment.');
  const buf = await readFile(photoFullPath(a.photo_path));
  res.set('Content-Type', sniffImageType(buf) || 'application/octet-stream');
  res.set('Cache-Control', 'private, max-age=3600');
  res.set('X-Content-Type-Options', 'nosniff');
  res.send(buf);
}));

standalone.delete('/:id', wrap(async (req, res) => {
  const aid = id(req.params.id);
  const a = await loadAssessmentRow(req, aid);
  const actions = await store.find('device_actions', { device_id: a.device_id });
  if (actions.some((x) => x.status === 'completed') && req.user.role !== 'admin') {
    throw new HttpError(409, 'This device has a completed action, so its assessments are kept as part of the record.');
  }
  await deleteAssessmentCascade(a);
  await syncDeviceStatus(a.device_id);
  res.status(204).end();
}));

// ---- Feedback: how useful was this recommendation? (feeds the AI usefulness metrics) ------------------------
const ACTIONS = ['repair', 'reuse', 'donate', 'parts_recovery', 'recycle'];

async function loadOwnAssessment(req, assessmentId) {
  const a = await store.get('assessments', assessmentId);
  const device = a && (await store.get('devices', a.device_id));
  if (!a || !device || device.user_id !== req.user.id) throw new HttpError(404, 'Assessment not found.');
}

const feedbackView = (f) => ({ rating: f.rating, will_follow: f.will_follow, chosen_action: f.chosen_action, comment: f.comment, updated_at: f.updated_at });

standalone.get('/:id/feedback', wrap(async (req, res) => {
  const aid = id(req.params.id);
  await loadOwnAssessment(req, aid);
  const f = await store.first('ai_feedback', { assessment_id: aid });
  res.json(f ? feedbackView(f) : null);
}));

// Required: rating and "will you follow it". Optional: what you plan to do, comment.
standalone.put('/:id/feedback', wrap(async (req, res) => {
  const aid = id(req.params.id);
  await loadOwnAssessment(req, aid);
  const rating = numberIn(req.body.rating, 'Rating', 1, 5);
  if (!Number.isInteger(rating)) throw new HttpError(400, 'Rating must be a whole number from 1 to 5.');
  const willFollow = oneOf(req.body.will_follow, 'Will follow', ['yes', 'partly', 'no']);
  const chosen = req.body.chosen_action ? oneOf(req.body.chosen_action, 'Chosen action', ACTIONS) : null;
  const comment = str(req.body.comment, 'Comment', { max: 500, optional: true });
  const data = { rating, will_follow: willFollow, chosen_action: chosen, comment };
  const existing = await store.first('ai_feedback', { assessment_id: aid });
  const saved = existing
    ? await store.update('ai_feedback', existing.id, data)
    : await store.insert('ai_feedback', { assessment_id: aid, user_id: req.user.id, ...data });
  res.json(feedbackView(saved));
}));
