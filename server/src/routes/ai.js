import { Router } from 'express';
import { store } from '../db/store.js';
import { requireRole, wrap } from '../middleware/auth.js';
import { aiAvailable, modelInfo } from '../ai/model.js';

const router = Router();

const ratio = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 1000 : null);

// Public: what the model is, how it was trained, and how it scored offline.
router.get('/model', (_req, res) => {
  res.json({ available: aiAvailable(), model: modelInfo() });
});

// Public: how useful the AI has been to real users. Aggregates only, nothing personal.
router.get('/usefulness', wrap(async (_req, res) => {
  const [assessments, feedback, actions] = await Promise.all([
    store.all('assessments'), store.all('ai_feedback'), store.all('device_actions'),
  ]);
  const byId = new Map(assessments.map((a) => [a.id, a]));
  const withAi = assessments.filter((a) => a.ai_action);

  const bySource = {};
  for (const a of assessments) if (a.decision_source) bySource[a.decision_source] = (bySource[a.decision_source] || 0) + 1;

  const aiDecided = withAi.filter((a) => a.decision_source === 'ai');
  const agreeSame = aiDecided.filter((a) => a.ai_action === a.rule_action).length;

  const ratings = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const followed = { yes: 0, partly: 0, no: 0 };
  for (const f of feedback) {
    ratings[f.rating] = (ratings[f.rating] || 0) + 1;
    followed[f.will_follow] = (followed[f.will_follow] || 0) + 1;
  }
  const nFeedback = feedback.length;
  const avg = nFeedback ? feedback.reduce((x, f) => x + f.rating, 0) / nFeedback : 0;
  const good = feedback.filter((f) => f.rating >= 4).length;

  const chosen = feedback.filter((f) => f.chosen_action && byId.has(f.assessment_id));
  const chosenSame = chosen.filter((f) => f.chosen_action === byId.get(f.assessment_id).result_action).length;

  // Follow-through: when a user finished an action that was recorded against a recommendation, did it match?
  const outcome = actions.filter((x) => x.status === 'completed' && x.assessment_id && byId.has(x.assessment_id));
  const outcomeSame = outcome.filter((x) => x.action === byId.get(x.assessment_id).result_action).length;

  res.json({
    recommendationsWithAi: withAi.length,
    decidedBy: bySource,
    aiAgreesWithRules: { n: aiDecided.length, rate: ratio(agreeSame, aiDecided.length) },
    feedback: {
      n: nFeedback,
      averageRating: nFeedback ? Math.round(avg * 100) / 100 : null,
      shareRated4or5: ratio(good, nFeedback),
      ratings,
      willFollow: followed,
      willFollowYesRate: ratio(followed.yes, nFeedback),
      willFollowYesOrPartlyRate: ratio(followed.yes + followed.partly, nFeedback),
    },
    chosenMatchesRecommendation: { n: chosen.length, rate: ratio(chosenSame, chosen.length) },
    completedMatchesRecommendation: { n: outcome.length, rate: ratio(outcomeSame, outcome.length) },
  });
}));

const CSV_COLUMNS = [
  'category', 'age_years', 'lifespan_years', 'condition', 'powers_on', 'screen_damage', 'water_damage',
  'battery_swollen', 'battery_health', 'software_supported', 'still_needed', 'cosmetic_only', 'repair_quote', 'label', 'source',
];
const csvCell = (v) => String(v ?? '').replace(/[,\r\n]/g, ' ');

// Admin: real labelled cases for retraining. Label = what the user actually completed, else what they said they will do.
// Save the download as server/ai-data/real_cases.csv and run `npm run ml:train`. Contains no names or emails.
router.get('/real-cases.csv', requireRole('admin'), wrap(async (_req, res) => {
  const [assessments, devices, categories, feedback, actions] = await Promise.all([
    store.all('assessments'), store.all('devices'), store.all('device_categories'), store.all('ai_feedback'), store.all('device_actions'),
  ]);
  const deviceById = new Map(devices.map((d) => [d.id, d]));
  const catById = new Map(categories.map((c) => [c.id, c]));
  const fbByAssessment = new Map(feedback.map((f) => [f.assessment_id, f]));
  const rows = [];
  for (const a of assessments) {
    const d = deviceById.get(a.device_id);
    const c = d && catById.get(d.category_id);
    if (!c) continue;
    const finished = actions
      .filter((x) => x.assessment_id === a.id && x.status === 'completed')
      .sort((p, q) => String(q.updated_at).localeCompare(String(p.updated_at)))[0];
    const label = finished?.action ?? fbByAssessment.get(a.id)?.chosen_action ?? null;
    if (!label) continue;
    rows.push({
      category: c.key, age_years: d.age_years, lifespan_years: c.typical_lifespan_years, condition: d.condition,
      answers: a.answers, label, source: finished ? 'real_completed' : 'real_feedback',
    });
  }
  const lines = [CSV_COLUMNS.join(',')];
  for (const r of rows) {
    const a = r.answers || {};
    lines.push([
      r.category, r.age_years, r.lifespan_years, r.condition, a.powers_on, a.screen_damage, a.water_damage, a.battery_swollen,
      a.battery_health, a.software_supported, a.still_needed, a.cosmetic_only, a.repair_quote, r.label, r.source,
    ].map(csvCell).join(','));
  }
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="real_cases.csv"');
  res.send(lines.join('\n') + '\n');
}));

export default router;
