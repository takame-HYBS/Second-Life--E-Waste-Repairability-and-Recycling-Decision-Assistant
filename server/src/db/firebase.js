// Connects to Firebase: Firestore (the database) and Authentication (sign-up, passwords, email verification).
// The Admin SDK is loaded only when first needed, so the code that does not touch data can be imported anywhere.
// Tests call setBackend() with an in-memory stand-in instead.
import { existsSync, readFileSync } from 'node:fs';
import { config } from '../config.js';

let backend = null;
let loading = null;

export function setBackend(b) {
  backend = b;
  loading = null;
}

export class FirebaseSetupError extends Error {}

function readServiceAccount() {
  const { serviceAccountJson, serviceAccountFile } = config.firebase;
  let raw = serviceAccountJson;
  if (!raw && existsSync(serviceAccountFile)) raw = readFileSync(serviceAccountFile, 'utf8');
  if (!raw) {
    throw new FirebaseSetupError(
      'Firebase is not set up yet: the service account key was not found. ' +
      `Save it as ${serviceAccountFile} (see FIREBASE_SETUP.md), or set FIREBASE_SERVICE_ACCOUNT.`
    );
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new FirebaseSetupError('The Firebase service account key is not valid JSON. Download a fresh key and try again.');
  }
}

async function connect() {
  const account = readServiceAccount(); // first, so a missing key gives the clear setup message
  const { initializeApp, cert, getApps } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const { getAuth } = await import('firebase-admin/auth');
  const app = getApps()[0] || initializeApp({ credential: cert(account), projectId: config.firebase.projectId || account.project_id });
  const db = getFirestore(app);
  try { db.settings({ ignoreUndefinedProperties: true }); } catch { /* already configured */ }
  return { db, auth: getAuth(app) };
}

async function get() {
  if (backend) return backend;
  loading ||= connect().then((b) => { backend = b; return b; }).catch((e) => { loading = null; throw e; });
  return loading;
}

export const getDb = async () => (await get()).db;
export const getAuth = async () => (await get()).auth;
