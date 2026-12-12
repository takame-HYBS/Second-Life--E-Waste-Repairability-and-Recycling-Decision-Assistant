// One-time setup: installs packages for the server and the website, then (if Firebase is configured)
// adds the starter data: device categories and the administrator account.
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { requireNode } from './check-node.mjs';

requireNode();

const run = (label, cmd, dir) => {
  console.log(`\n> ${label}...`);
  const r = spawnSync(cmd, { cwd: new URL(`../${dir}/`, import.meta.url), stdio: 'inherit', shell: true });
  if (r.status !== 0) {
    console.error(`\nSetup stopped at: ${label}.`);
    console.error('If it mentions "network", "ENOTFOUND" or "ETIMEDOUT", check your internet connection and run "npm run setup" again.');
    process.exit(r.status || 1);
  }
};

run('Installing server packages', 'npm install', 'server');
run('Installing website packages', 'npm install', 'client');

const file = (rel) => existsSync(new URL(`../${rel}`, import.meta.url));
const missing = [
  [file('client/.env'), 'client/.env  (your Firebase web settings)'],
  [file('server/.env'), 'server/.env  (ADMIN_EMAIL and ADMIN_PASSWORD)'],
  [file('server/serviceAccountKey.json'), 'server/serviceAccountKey.json  (your Firebase private key)'],
].filter(([ok]) => !ok).map(([, name]) => name);

if (missing.length) {
  console.log('\nPackages are installed. The app also needs Firebase, and these files are still missing:');
  for (const m of missing) console.log(`  - ${m}`);
  console.log('\nFollow FIREBASE_SETUP.md to create them (about 10 minutes), then run:  npm run seed');
  console.log('After that, start the app with:  npm run dev');
  process.exit(0);
}

run('Adding starter data (device categories, administrator account)', 'npm run seed', 'server');
console.log('\nSetup finished. Start the app with:  npm run dev');
console.log('Then open http://localhost:5173 and sign in with the ADMIN_EMAIL and ADMIN_PASSWORD from server/.env');
