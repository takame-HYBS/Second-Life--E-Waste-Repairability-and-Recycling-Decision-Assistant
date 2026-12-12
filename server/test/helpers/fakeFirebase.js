// In-memory stand-in for Firestore + Firebase Authentication, used only by the tests.
// It implements just the parts of the Admin SDK the app uses, and enforces some real Firestore rules
// (no undefined values, no arrays directly inside arrays, 1 MiB document limit) so mistakes show up in tests.

const clone = (v) => structuredClone(v);

function assertValid(value, path = 'doc') {
  if (value === undefined) throw new Error(`Firestore rejects undefined (${path})`);
  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      if (Array.isArray(v)) throw new Error(`Firestore rejects nested arrays (${path}[${i}])`);
      assertValid(v, `${path}[${i}]`);
    });
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) assertValid(v, `${path}.${k}`);
  }
}

export function createFakeFirebase() {
  const collections = new Map();
  const table = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };

  const docRef = (name, id) => ({
    id,
    async get() {
      const d = table(name).get(id);
      return { exists: d !== undefined, id, data: () => (d === undefined ? undefined : clone(d)) };
    },
    async set(data) {
      assertValid(data, `${name}/${id}`);
      if (JSON.stringify(data).length > 1_000_000) throw new Error('Document too large for Firestore');
      table(name).set(id, clone(data));
    },
    async delete() { table(name).delete(id); },
  });

  const query = (name, filters) => ({
    where(field, op, value) {
      if (op !== '==') throw new Error(`fake Firestore only supports == (got ${op})`);
      return query(name, [...filters, [field, value]]);
    },
    async get() {
      const docs = [...table(name).entries()]
        .filter(([, d]) => filters.every(([f, v]) => d[f] === v))
        .map(([id, d]) => ({ id, exists: true, data: () => clone(d) }));
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  });

  let lock = Promise.resolve();
  const db = {
    settings() {},
    collection: (name) => ({ ...query(name, []), doc: (id) => docRef(name, String(id)) }),
    // Transactions run one at a time, like a database that retries on contention.
    runTransaction(fn) {
      const run = lock.then(async () => {
        const writes = [];
        const t = {
          get: (ref) => ref.get(),
          set: (ref, data) => { writes.push(() => ref.set(data)); },
        };
        const result = await fn(t);
        for (const w of writes) await w();
        return result;
      });
      lock = run.catch(() => {});
      return run;
    },
  };

  // ---- Authentication -------------------------------------------------------------------------------------
  const users = new Map(); // uid -> user
  let n = 0;
  const err = (code, message = code) => Object.assign(new Error(message), { code });

  const auth = {
    async createUser({ email, password, displayName, emailVerified = false }) {
      email = String(email).toLowerCase();
      if ([...users.values()].some((u) => u.email === email)) throw err('auth/email-already-exists');
      if (!password || password.length < 6) throw err('auth/invalid-password');
      const uid = `uid${++n}`;
      users.set(uid, { uid, email, password, displayName, emailVerified, disabled: false });
      return { ...users.get(uid) };
    },
    async getUserByEmail(email) {
      const u = [...users.values()].find((x) => x.email === String(email).toLowerCase());
      if (!u) throw err('auth/user-not-found');
      return { ...u };
    },
    async updateUser(uid, patch) {
      if (!users.has(uid)) throw err('auth/user-not-found');
      Object.assign(users.get(uid), patch);
    },
    async deleteUser(uid) {
      if (!users.delete(uid)) throw err('auth/user-not-found');
    },
    // A token records whether the email was verified at the moment it was issued, like a real Firebase ID token.
    async verifyIdToken(token) {
      const m = /^fakeid:(uid\d+):([01])$/.exec(String(token));
      if (!m) throw err('auth/argument-error', 'Decoding Firebase ID token failed');
      const u = users.get(m[1]);
      if (!u) throw err('auth/user-not-found');
      if (u.disabled) throw err('auth/user-disabled');
      return { uid: u.uid, email: u.email, email_verified: m[2] === '1' };
    },
  };

  // ---- Helpers the tests use to act like the browser's Firebase SDK ---------------------------------------
  const helpers = {
    users,
    // Sign up in the browser: returns the ID token the website would then send to the API.
    async signUp(email, password = 'password123', { verified = false, name = 'Test' } = {}) {
      const u = await auth.createUser({ email, password, displayName: name, emailVerified: verified });
      return helpers.tokenFor(u.uid);
    },
    tokenFor(idOrEmail) {
      const u = users.get(idOrEmail) || [...users.values()].find((x) => x.email === String(idOrEmail).toLowerCase());
      if (!u) throw new Error(`No fake Firebase user ${idOrEmail}`);
      return `fakeid:${u.uid}:${u.emailVerified ? 1 : 0}`;
    },
    // Clicking the link in the verification email.
    verifyEmail(email) {
      [...users.values()].find((x) => x.email === email).emailVerified = true;
    },
  };

  return { db, auth, helpers, collections };
}
