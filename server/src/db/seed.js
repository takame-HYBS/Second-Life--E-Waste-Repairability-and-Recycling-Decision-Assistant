// Seeds the device categories and the administrator account in Firebase. No places are added: add real ones in Admin.
// Run with: npm run seed   (safe to re-run)
import { pathToFileURL } from 'node:url';
import { getAuth } from './firebase.js';
import { store } from './store.js';

const categories = [
  ['phone', 'Mobile phone', true, true, 4],
  ['laptop', 'Laptop', true, true, 6],
  ['tablet', 'Tablet', true, true, 5],
  ['peripheral', 'Small peripheral (mouse, keyboard, charger, etc.)', false, false, 5],
];

export async function seedAll({
  adminEmail = (process.env.ADMIN_EMAIL || '').toLowerCase(),
  adminPassword = process.env.ADMIN_PASSWORD || '',
  log = () => {},
} = {}) {
  for (const [key, label, has_battery, stores_data, typical_lifespan_years] of categories) {
    if (!(await store.first('device_categories', { key }))) {
      await store.insert('device_categories', { key, label, has_battery, stores_data, typical_lifespan_years, active: true });
    }
  }

  if (adminEmail) {
    const auth = await getAuth();
    let fb;
    try {
      fb = await auth.getUserByEmail(adminEmail);
      if (!fb.emailVerified) await auth.updateUser(fb.uid, { emailVerified: true });
    } catch (err) {
      if (err.code !== 'auth/user-not-found') throw err;
      if (!adminPassword) throw new Error('ADMIN_PASSWORD is required to create the administrator account for the first time.');
      fb = await auth.createUser({ email: adminEmail, password: adminPassword, displayName: 'Administrator', emailVerified: true });
    }
    const existing = await store.first('users', { uid: fb.uid });
    if (existing) {
      if (existing.role !== 'admin' || !existing.active) await store.update('users', existing.id, { role: 'admin', active: true });
    } else {
      await store.insert('users', { uid: fb.uid, name: 'Administrator', email: adminEmail, role: 'admin', active: true });
    }
    log(`Administrator ready: ${adminEmail}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { config } = await import('../config.js');
  void config;
  try {
    if (!process.env.ADMIN_EMAIL) throw new Error('Set ADMIN_EMAIL (and ADMIN_PASSWORD the first time) in server/.env. See FIREBASE_SETUP.md.');
    await seedAll({ log: console.log });
    console.log('Seeded the device categories and the administrator account.');
  } catch (err) {
    console.error(`\nSeeding failed: ${err.message}`);
    process.exit(1);
  }
  process.exit(0);
}
