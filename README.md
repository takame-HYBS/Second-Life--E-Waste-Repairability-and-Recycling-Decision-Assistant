# Second Life: E-Waste Repairability and Recycling Decision Assistant

Helps people decide whether an old electronic device should be **repaired, kept, donated, mined for parts, or recycled**,
and shows verified places that can help.

- **Frontend:** React + Tailwind CSS (Vite), Leaflet + OpenStreetMap
- **Backend:** Node.js + Express
- **Database:** Firebase Firestore (all app data)
- **Login:** Firebase Authentication (email + password) with a **required email verification link**
- **AI:** a trained machine-learning model makes the recommendation (`server/src/ai/`, training code in `server/ml/`), with a rule engine (`server/src/engine/recommend.js`) as a second opinion and safety override. A pretrained image model can suggest the device type from a photo. See `AI_REPORT.md`.

## How to run (quick start)

You need **Node.js LTS** (22.13 or newer) from https://nodejs.org and a free **Firebase project**.

1. Install Node.js, then restart VS Code.
2. Get the project: download it from GitHub (green **Code** button > **Download ZIP**, then unzip it) or run `git clone <repo link>`.
3. Create the Firebase project and the three settings files by following **`FIREBASE_SETUP.md`** (about 10 minutes):
   `client/.env`, `server/.env` and `server/serviceAccountKey.json`.
4. Open the folder that contains `package.json`, `client` and `server` in VS Code, open a terminal and run:
   ```
   npm run setup
   npm run dev
   ```
5. Open **http://localhost:5173**. Sign in with the `ADMIN_EMAIL` and `ADMIN_PASSWORD` you put in `server/.env`, or create an account.
   New accounts must click the verification link that Firebase emails to them before they can use the app.

The Firebase key files are secrets and are **not** in this repository (they are in `.gitignore`).
Whoever runs the project needs their own Firebase project, or the group leader's files.

### If something goes wrong

| Message or symptom | Fix |
|---|---|
| `npm is not recognized` | Node.js is not installed, or VS Code needs to be closed and reopened after installing it |
| PowerShell says running scripts is disabled | Run `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` once, or use Command Prompt |
| "needs 22.13.0 or newer" | Install the current **LTS** version from nodejs.org |
| `ENOTFOUND` / `network` during setup | No internet or a blocked network. Reconnect and run `npm run setup` again |
| `EADDRINUSE` / port already in use | Another copy is running. Close the other terminal, or restart your computer |
| "Firebase is not connected yet" / key not found / verification email problems | See the table at the end of `FIREBASE_SETUP.md` |
| Website loads but "Failed to fetch" | The API is not running. Keep `npm run dev` open and look for red errors |

### Run the pieces separately (optional)

```
cd server && npm run dev      # API on http://localhost:4000
cd client && npm run dev      # website on http://localhost:5173 (proxies /api to :4000)
```

## Tests

```
npm test
```

Runs the recommendation-engine, AI-model and API integration tests. The API tests use an in-memory stand-in for Firebase,
so they never touch your real data, and they exercise sign-up profiles, email-verification gating, the Devices CRUD module, required-field validation, permissions, recommendations, actions, locations, stats and admin).
Your real data is never touched.

## Roles

| Role | Can do |
|---|---|
| Device owner | Register devices, answer the questionnaire (optional photo), see recommendations, record actions, view own impact |
| Partner | Create/edit/delete own locations. New and edited listings stay hidden until an admin verifies them |
| Administrator | Manage users, categories, all locations (verify/edit/delete), review user reports, see everyone's impact |

Self-registration can only create device owners and partners. Admins are created by the seed or by another admin.

## How the recommendation works

Every option (reuse, repair, donate, parts recovery, recycle) starts at 0. Rules add or subtract points, and **each point
is recorded with a plain-language reason** that the app shows next to the result. Rules cover condition, repair cost vs.
estimated current value, age vs. typical lifespan, security-update support, liquid damage, cosmetic-only damage,
and whether you still need the device.

Safety behaviour:
- A **swollen battery** overrides scoring: result is recycle/professional handling, with no DIY instructions.
- Confidence is capped at *medium* when the repair cost is only a rough estimate or key answers are missing.
- Output is always labelled as guidance, not a diagnosis.

**Prices are placeholders.** `CATEGORY_DEFAULTS` in `recommend.js` holds rough peso figures for new price and repair cost.
Replace them with real local pricing before relying on the cost rules.

## Photos

An assessment can include a photo. It is stored privately (owner and admin only) as a reference and is never fed into the
recommendation. On the *Add a device* form, an optional pretrained image model running in the browser can suggest the device type.

## Data rules (accountability)

- Device status (registered, assessed, in progress, completed) is derived from its assessments and actions, never set directly.
- Once a device has a **completed** action, owners can no longer edit/delete the device, its assessments, or that action
  (they can add notes). Admins can correct or remove them.
- Users who own devices cannot be deleted, only deactivated. Categories in use cannot be deleted, only deactivated.
- Deleting a location keeps action history (the link is cleared).
- The last active administrator cannot be demoted, deactivated or deleted.

## Project layout

```
scripts/               setup.mjs, dev.mjs (one-command setup and start)
server/src/engine/     recommend.js (rule engine: second opinion and safety override)
server/src/routes/     auth, categories, devices, assessments, actions, locations, stats, admin, ai
server/src/db/         firebase.js (connection), store.js (Firestore data layer), seed.js
server/test/           engine tests + API integration tests
client/src/pages/      one file per screen
```

## Known limits / next steps

- Photos are stored on the server's local disk (`server/uploads`), not in Firebase Storage. On free hosts they can disappear on restart.
- The location list is not paginated, and there is no "near me" sorting yet.
- Searching and totals are computed in the server from Firestore data. That is fine for a class project, and would need Firestore queries and indexes at larger scale.
- Firebase limits how many verification emails it sends per day on the free plan.
