const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'linux-monitor-auth-default-'));
const DATA_DIR = path.join(ROOT, 'data');
const BACKUP_DIR = path.join(ROOT, 'backups');
const SOURCE_DIR = path.join(ROOT, 'source');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });
fs.mkdirSync(SOURCE_DIR, { recursive: true });

// Sem PANEL_AUTH e sem PANEL_TOKEN: o padrão é painel aberto.
delete process.env.PANEL_AUTH;
delete process.env.PANEL_TOKEN;
process.env.DATA_DIR = DATA_DIR;
process.env.BACKUP_DIR = BACKUP_DIR;
process.env.BACKUP_PATHS = SOURCE_DIR;
process.env.SMB_ROOT = path.join(ROOT, 'smb');
process.env.HOST = '127.0.0.1';

const { server } = require('../server');

let base = '';

test.before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  require('../modules/backup')._internals.stopSchedulers();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(ROOT, { recursive: true, force: true });
});

test('padrão sem token: verify informa authDisabled e não cria .panel-token', async () => {
  const res = await fetch(`${base}/api/auth/verify`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true, authDisabled: true });
  assert.equal(fs.existsSync(path.join(DATA_DIR, '.panel-token')), false);
});

test('padrão sem token: API responde sem Authorization', async () => {
  const status = await fetch(`${base}/api/status`);
  assert.equal(status.status, 200);
  assert.ok((await status.json()).cpu);

  const backup = await fetch(`${base}/api/backup/status`);
  assert.equal(backup.status, 200);
});
