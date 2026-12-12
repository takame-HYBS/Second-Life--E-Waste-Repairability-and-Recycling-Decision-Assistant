// Production start: makes sure the starter data exists in Firebase (safe to repeat), then runs the server,
// which also serves the built website.
import { spawnSync, spawn } from 'node:child_process';
const server = new URL('../server/', import.meta.url);
process.env.NODE_ENV ||= 'production';
if (process.env.ADMIN_EMAIL) {
  const r = spawnSync('npm run seed', { cwd: server, stdio: 'inherit', shell: true, env: process.env });
  if (r.status !== 0) process.exit(r.status || 1);
}
const child = spawn('node src/index.js', { cwd: server, stdio: 'inherit', shell: true, env: process.env });
child.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
