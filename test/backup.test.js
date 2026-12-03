const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'linux-monitor-test-'));
const BACKUP_DIR = path.join(ROOT, 'backups');
const SOURCE_DIR = path.join(ROOT, 'source');
const DATA_DIR = path.join(ROOT, 'data');

fs.mkdirSync(BACKUP_DIR, { recursive: true });
fs.mkdirSync(SOURCE_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.writeFileSync(path.join(SOURCE_DIR, 'arquivo.txt'), 'conteudo de teste\n'.repeat(200));

process.env.DATA_DIR = DATA_DIR;
process.env.BACKUP_DIR = BACKUP_DIR;
process.env.BACKUP_PATHS = SOURCE_DIR;
process.env.BACKUP_RETENTION = '2';
delete process.env.PANEL_AUTH;
process.env.PANEL_TOKEN = 'token-de-teste';
process.env.SMB_ROOT = path.join(ROOT, 'smb');
process.env.HOST = '127.0.0.1';

const { server } = require('../server');

const TOKEN = 'token-de-teste';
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

async function api(pathname, { method = 'GET', body, token = TOKEN, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (token) requestHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';

  const res = await fetch(base + pathname, {
    method,
    headers: requestHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { res, json, text };
}

test('exige token em todas as rotas de API', async () => {
  const unauthorized = await api('/api/backup/status', { token: '' });
  assert.equal(unauthorized.res.status, 401);

  const queryToken = await api(`/api/backup/status?token=${TOKEN}`, { token: '' });
  assert.equal(queryToken.res.status, 200);

  const verify = await api('/api/auth/verify');
  assert.equal(verify.res.status, 200);
});

test('lista destinos com o contrato usado pelo frontend', async () => {
  const { res, json } = await api('/api/backup/destinations');
  assert.equal(res.status, 200);
  assert.equal(json.success, true);

  const local = json.destinations.find(destination => destination.path === BACKUP_DIR);
  assert.ok(local);
  assert.equal(typeof local.label, 'string');
  assert.equal(local.available, true);
});

test('faz CRUD de compartilhamentos SMB sem expor a senha', async () => {
  const created = await api('/api/backup/shares', {
    method: 'POST',
    body: {
      name: 'Share Teste',
      server: 'nas.local',
      share: 'backup',
      username: 'usuario',
      password: 'segredo',
      autoMount: false,
      mountNow: false
    }
  });

  assert.equal(created.res.status, 200);
  assert.equal(created.json.share.hasPassword, true);
  assert.equal(created.json.share.password, undefined);

  const stored = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'backup-shares.json'), 'utf-8'));
  assert.equal(stored[0].password, undefined);

  const credentialFile = path.join(DATA_DIR, 'smb-credentials', `${created.json.share.id}.cred`);
  assert.equal(fs.existsSync(credentialFile), true);
  assert.match(fs.readFileSync(credentialFile, 'utf-8'), /password=segredo/);
  assert.equal(fs.statSync(credentialFile).mode & 0o777, 0o600);

  const updated = await api(`/api/backup/shares/${created.json.share.id}`, {
    method: 'PUT',
    body: {
      name: 'Share Teste 2',
      server: 'nas.local',
      share: 'backup',
      username: 'usuario',
      password: '',
      autoMount: false,
      mountNow: false
    }
  });
  assert.equal(updated.res.status, 200);
  assert.equal(updated.json.share.hasPassword, true);
  assert.match(fs.readFileSync(credentialFile, 'utf-8'), /password=segredo/);

  const removed = await api(`/api/backup/shares/${created.json.share.id}`, { method: 'DELETE' });
  assert.equal(removed.res.status, 200);
  assert.equal(fs.existsSync(credentialFile), false);
});

test('valida e edita agendamentos com cron real', async () => {
  const { normalizeCronExpression } = require('../modules/backup')._internals;
  assert.equal(normalizeCronExpression('5,10,45'), '45 10 * * 5');

  const invalid = await api('/api/backup/schedule', {
    method: 'POST',
    body: { name: 'Inválido', cronExpression: 'lixo' }
  });
  assert.equal(invalid.res.status, 400);

  const created = await api('/api/backup/schedule', {
    method: 'POST',
    body: { name: 'Noturno', cronExpression: '30 3 * * 1', destination: BACKUP_DIR }
  });
  assert.equal(created.res.status, 200);
  assert.equal(created.json.schedule.cronExpression, '30 3 * * 1');
  assert.equal(created.json.schedule.enabled, true);

  const id = created.json.schedule.id;

  const updated = await api(`/api/backup/schedule/${id}`, {
    method: 'PUT',
    body: { name: 'Noturno 2', cronExpression: '0 4 * * *', destination: BACKUP_DIR }
  });
  assert.equal(updated.res.status, 200);
  assert.equal(updated.json.schedule.name, 'Noturno 2');

  const toggled = await api(`/api/backup/schedule/${id}/toggle`, { method: 'POST' });
  assert.equal(toggled.res.status, 200);
  assert.equal(toggled.json.schedule.enabled, false);

  const removed = await api(`/api/backup/schedule/${id}`, { method: 'DELETE' });
  assert.equal(removed.res.status, 200);
});

test('lista, baixa e exclui backups com validação de caminho', async () => {
  const older = path.join(BACKUP_DIR, 'linux-monitor-old-1.tar.gz');
  const newer = path.join(BACKUP_DIR, 'linux-monitor-old-2.tar.gz');
  fs.writeFileSync(older, 'backup antigo 1');
  fs.writeFileSync(newer, 'backup antigo 2');
  const now = Date.now() / 1000;
  fs.utimesSync(older, now - 120, now - 120);
  fs.utimesSync(newer, now - 60, now - 60);

  const list = await api(`/api/backup/list?destination=${encodeURIComponent(BACKUP_DIR)}`);
  assert.equal(list.res.status, 200);
  assert.equal(list.json.backups[0].name, 'linux-monitor-old-2.tar.gz');
  assert.ok(list.json.backups[0].created);

  const download = await fetch(
    `${base}/api/backup/backups/linux-monitor-old-1.tar.gz?destination=${encodeURIComponent(BACKUP_DIR)}&token=${TOKEN}`
  );
  assert.equal(download.status, 200);
  assert.equal(await download.text(), 'backup antigo 1');

  const traversal = await api(
    `/api/backup/status/..%2F..%2Fetc%2Fpasswd?destination=${encodeURIComponent(BACKUP_DIR)}`
  );
  assert.equal(traversal.json.exists, false);

  const traversalDownload = await api(
    `/api/backup/backups/..%2F..%2Fetc%2Fpasswd?destination=${encodeURIComponent(BACKUP_DIR)}`
  );
  assert.equal(traversalDownload.res.status, 404);

  const invalidDestination = await api('/api/backup/list?destination=%2Fetc');
  assert.equal(invalidDestination.res.status, 400);

  const removed = await api(
    `/api/backup/backups/linux-monitor-old-1.tar.gz?destination=${encodeURIComponent(BACKUP_DIR)}`,
    { method: 'DELETE' }
  );
  assert.equal(removed.res.status, 200);
  assert.equal(fs.existsSync(older), false);
});

test('executa backup real, verifica checksum e aplica retenção', async () => {
  const invalid = await api('/api/backup/start', { method: 'POST', body: { destination: '/etc' } });
  assert.equal(invalid.res.status, 400);

  const started = await api('/api/backup/start', { method: 'POST', body: { destination: BACKUP_DIR } });
  assert.equal(started.res.status, 200);
  assert.equal(started.json.running, true);

  let status = started.json;
  const deadline = Date.now() + 30000;
  while (status.running && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 250));
    const polled = await api('/api/backup/status');
    status = polled.json;
  }

  assert.equal(status.running, false, 'backup deveria terminar dentro do tempo limite');
  const last = status.history[0];
  assert.equal(last.status, 'success', last.error || 'backup falhou');
  assert.equal(last.verified, true);
  assert.match(last.checksum, /^[a-f0-9]{64}$/);
  assert.ok(last.size > 0);
  assert.ok(fs.existsSync(last.file));
  assert.equal(fs.readFileSync(`${last.file}.sha256`, 'utf-8').split(' ')[0], last.checksum);

  const remaining = fs.readdirSync(BACKUP_DIR).filter(name => name.endsWith('.tar.gz'));
  assert.equal(remaining.length, 2, 'retenção deve manter apenas 2 backups');
  assert.ok(remaining.includes(last.name));
});
