const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'linux-monitor-auth-off-'));
const DATA_DIR = path.join(ROOT, 'data');
const BACKUP_DIR = path.join(ROOT, 'backups');
const SOURCE_DIR = path.join(ROOT, 'source');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });
fs.mkdirSync(SOURCE_DIR, { recursive: true });

// Precisa ser definido antes do require: server.js lê o ambiente no carregamento.
delete process.env.PANEL_TOKEN;
process.env.PANEL_AUTH = 'off';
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

test('PANEL_AUTH=off: verify informa authDisabled e não cria .panel-token', async () => {
  const res = await fetch(`${base}/api/auth/verify`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true, authDisabled: true });
  assert.equal(fs.existsSync(path.join(DATA_DIR, '.panel-token')), false);
});

test('PANEL_AUTH=off: API responde sem Authorization', async () => {
  const status = await fetch(`${base}/api/status`);
  assert.equal(status.status, 200);
  const data = await status.json();
  assert.equal(typeof data.os.hostname, 'string');
  assert.ok(data.cpu && data.mem);

  const backup = await fetch(`${base}/api/backup/status`);
  assert.equal(backup.status, 200);
  assert.equal((await backup.json()).success, true);
});

test('PANEL_AUTH=off: header de token não é necessário nem bloqueia', async () => {
  const withHeader = await fetch(`${base}/api/backup/status`, {
    headers: { Authorization: 'Bearer qualquer-token' }
  });
  assert.equal(withHeader.status, 200);
});
