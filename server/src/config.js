import 'dotenv/config';
import { fileURLToPath } from 'node:url';

const here = (rel) => fileURLToPath(new URL(rel, import.meta.url));

const isProd = process.env.NODE_ENV === 'production';

export const config = {
  isProd,
  port: Number(process.env.PORT || 4000),
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  uploadDir: process.env.UPLOAD_DIR || here('../uploads'),
  maxUploadBytes: 5 * 1024 * 1024,
  // Firebase (Authentication + Firestore). See FIREBASE_SETUP.md.
  // Give the service-account key either as a file (local) or as the JSON text in an environment variable (hosting).
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID || '',
    serviceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT || '',
    serviceAccountFile: process.env.FIREBASE_SERVICE_ACCOUNT_FILE || here('../serviceAccountKey.json'),
  },
};
