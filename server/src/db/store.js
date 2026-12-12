// A small data layer over Firestore. Every record has a numeric `id` (so the website and API URLs stay simple),
// stored as the document id, plus `created_at` / `updated_at` timestamps as ISO text.
//
// Only equality filters are sent to Firestore (no custom indexes needed). Everything else (sorting, searching,
// joining) is done in the route code, which is fine at the size of this app.
import { getDb } from './firebase.js';

// Complex values are stored as JSON text so Firestore never rejects them (nested arrays, undefined, size surprises).
const JSON_FIELDS = new Set(['answers', 'ranking', 'explanation', 'safety_notes', 'ai_probabilities', 'ai_factors']);

const encode = (data) => {
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    out[k] = JSON_FIELDS.has(k) && v !== null ? JSON.stringify(v) : v;
  }
  return out;
};

const decode = (data) => {
  const out = {};
  for (const [k, v] of Object.entries(data)) {
    if (JSON_FIELDS.has(k) && typeof v === 'string') {
      try { out[k] = JSON.parse(v); } catch { out[k] = v; }
    } else out[k] = v;
  }
  return out;
};

export const nowIso = () => new Date().toISOString();

async function nextId(db, collection) {
  const ref = db.collection('_counters').doc(collection);
  return db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const n = snap.exists ? snap.data().next : 1;
    t.set(ref, { next: n + 1 });
    return n;
  });
}

export const store = {
  async get(collection, id) {
    if (!Number.isInteger(Number(id))) return null;
    const snap = await (await getDb()).collection(collection).doc(String(id)).get();
    return snap.exists ? decode(snap.data()) : null;
  },

  // filters: { field: value, ... } (all must match)
  async find(collection, filters = {}) {
    let q = (await getDb()).collection(collection);
    for (const [field, value] of Object.entries(filters)) q = q.where(field, '==', value);
    const snap = await q.get();
    return snap.docs.map((d) => decode(d.data()));
  },

  async first(collection, filters) {
    return (await store.find(collection, filters))[0] || null;
  },

  all(collection) {
    return store.find(collection);
  },

  async insert(collection, data) {
    const db = await getDb();
    const id = await nextId(db, collection);
    const now = nowIso();
    const doc = { ...data, id, created_at: data.created_at ?? now, updated_at: data.updated_at ?? now };
    await db.collection(collection).doc(String(id)).set(encode(doc));
    return decode(encode(doc));
  },

  // Merges the given fields into an existing record. Returns the new record, or null if it does not exist.
  async update(collection, id, patch, { touch = true } = {}) {
    const db = await getDb();
    const ref = db.collection(collection).doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) return null;
    const next = { ...decode(snap.data()), ...patch, ...(touch ? { updated_at: nowIso() } : {}) };
    await ref.set(encode(next));
    return decode(encode(next));
  },

  async remove(collection, id) {
    const ref = (await getDb()).collection(collection).doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  },
};

// Sort helpers used by the routes.
export const newestFirst = (field = 'created_at') => (a, b) =>
  String(b[field] ?? '').localeCompare(String(a[field] ?? '')) || b.id - a.id;
export const byText = (field) => (a, b) => (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0);
