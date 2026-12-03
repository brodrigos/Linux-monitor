const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'linux-monitor-modules-'));
const DATA_DIR = path.join(ROOT, 'data');
const BACKUP_DIR = path.join(ROOT, 'backups');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

process.env.DATA_DIR = DATA_DIR;
process.env.BACKUP_DIR = BACKUP_DIR;
process.env.BACKUP_PATHS = DATA_DIR;
delete process.env.PANEL_AUTH;
process.env.PANEL_TOKEN = 'token-de-teste';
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

async function api(pathname, { method = 'GET', body } = {}) {
  const headers = { Authorization: `Bearer ${TOKEN}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(base + pathname, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { res, json };
}

test('status entrega o contrato consumido pelo dashboard', async () => {
  const { res, json } = await api('/api/status');
  assert.equal(res.status, 200);
  assert.equal(typeof json.os.hostname, 'string');
  assert.equal(typeof json.os.uptime, 'number');
  assert.equal(typeof json.cpu.load, 'number');
  assert.ok(Array.isArray(json.cpu.loadPerCore));
  assert.equal(typeof json.mem.usagePercent, 'number');
  assert.ok(json.mem.usagePercent >= 0 && json.mem.usagePercent <= 100);
  assert.equal(typeof json.mem.swapused, 'number');
  assert.ok(Array.isArray(json.disks));
  assert.equal(typeof json.os.root, 'boolean');
});

test('serviços e processos respondem no formato da interface', async () => {
  const services = await api('/api/services');
  assert.equal(services.res.status, 200);
  assert.equal(services.json.success, true);
  assert.ok(Array.isArray(services.json.services));

  for (const service of services.json.services.slice(0, 5)) {
    assert.match(service.name, /\.service$/);
    assert.equal(typeof service.description, 'string');
    assert.equal(typeof service.active, 'string');
  }

  const processes = await api('/api/processes');
  assert.equal(processes.res.status, 200);
  assert.ok(Array.isArray(processes.json.processes));
  assert.ok(processes.json.processes.length > 0);
  const [first] = processes.json.processes;
  assert.equal(typeof first.pid, 'number');
  assert.equal(typeof first.name, 'string');
  assert.equal(typeof first.cpu, 'number');
});

test('ações de serviço e processo validam entrada sem executar nada', async () => {
  const badAction = await api('/api/service/action', {
    method: 'POST',
    body: { action: 'rm -rf', service: 'ssh.service' }
  });
  assert.equal(badAction.res.status, 400);

  const injection = await api('/api/service/action', {
    method: 'POST',
    body: { action: 'restart', service: 'ssh.service; rm -rf /' }
  });
  assert.equal(injection.res.status, 400);

  const protectedPid = await api('/api/process/action', {
    method: 'POST',
    body: { pid: 1, signal: 'SIGKILL' }
  });
  assert.equal(protectedPid.res.status, 400);

  const badSignal = await api('/api/process/action', {
    method: 'POST',
    body: { pid: 999999, signal: 'SIGWHATEVER' }
  });
  assert.equal(badSignal.res.status, 400);
});

test('finaliza um processo do próprio usuário sem exigir root', async () => {
  const { spawn } = require('node:child_process');
  const child = spawn('sleep', ['60'], { stdio: 'ignore' });
  const exited = new Promise(resolve => child.once('exit', resolve));

  try {
    const { res, json } = await api('/api/process/action', {
      method: 'POST',
      body: { pid: child.pid, signal: 'TERM' }
    });
    assert.equal(res.status, 200);
    assert.equal(json.success, true);
    await exited;
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});

test('ações privilegiadas exigem root quando o painel roda sem root', async t => {
  const { isRoot } = require('../modules/privileges');
  if (isRoot()) return t.skip('teste roda como root');

  const cleanup = await api('/api/disk/cleanup', { method: 'POST', body: { target: 'tmp' } });
  assert.equal(cleanup.res.status, 403);
  assert.match(cleanup.json.error, /root/);

  const clearCache = await api('/api/memory/clear-cache', { method: 'POST' });
  assert.equal(clearCache.res.status, 403);

  const service = await api('/api/service/action', {
    method: 'POST',
    body: { action: 'restart', service: 'ssh.service' }
  });
  assert.equal(service.res.status, 403);
});

test('apps responde lista e recusa nome ou gerenciador inválido', async () => {
  const list = await api('/api/apps');
  assert.equal(list.res.status, 200);
  assert.equal(list.json.success, true);
  assert.ok(Array.isArray(list.json.apps));
  assert.ok(Array.isArray(list.json.managers));

  const invalid = await api('/api/apps/remove', {
    method: 'POST',
    body: { name: '../../etc/passwd' }
  });
  assert.equal(invalid.res.status, 400);

  const optionInjection = await api('/api/apps/remove', {
    method: 'POST',
    body: { name: '--force', manager: 'snap' }
  });
  assert.equal(optionInjection.res.status, 400);

  const unknownManager = await api('/api/apps/remove', {
    method: 'POST',
    body: { name: 'git', manager: 'portage' }
  });
  assert.equal(unknownManager.res.status, 400);

  const essential = await api('/api/apps/remove', {
    method: 'POST',
    body: { name: 'sudo', manager: 'dpkg' }
  });
  assert.equal(essential.res.status, 400);
  assert.match(essential.json.error, /essencial/);
});

test('disco lista diretório, bloqueia caminhos inválidos e sugere limpeza', async () => {
  const scan = await api(`/api/disk/scan?path=${encodeURIComponent(DATA_DIR)}`);
  assert.equal(scan.res.status, 200);
  assert.equal(scan.json.success, true);
  assert.ok(Array.isArray(scan.json.items));

  const relative = await api('/api/disk/scan?path=../../etc');
  assert.equal(relative.res.status, 400);

  const blocked = await api('/api/disk/scan?path=%2Fproc');
  assert.equal(blocked.res.status, 400);

  const suggestions = await api('/api/disk/suggestions');
  assert.equal(suggestions.res.status, 200);
  const ids = suggestions.json.suggestions.map(item => item.id);
  assert.deepEqual(ids, ['journal', 'apt', 'tmp', 'snaps']);

  const invalidCleanup = await api('/api/disk/cleanup', { method: 'POST', body: { target: 'tudo' } });
  assert.equal(invalidCleanup.res.status, 400);
});

test('disco bloqueia subcaminhos e informa truncamento ordenado', async () => {
  const many = path.join(ROOT, 'many');
  fs.mkdirSync(many, { recursive: true });
  for (let i = 0; i < 305; i += 1) {
    fs.writeFileSync(path.join(many, `arquivo-${String(i).padStart(3, '0')}.txt`), 'x');
  }

  const { res, json } = await api(`/api/disk/scan?path=${encodeURIComponent(many)}`);
  assert.equal(res.status, 200);
  assert.equal(json.total, 305);
  assert.equal(json.truncated, true);
  assert.equal(json.items.length, 300);

  const names = json.items.map(item => item.name);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));

  const blockedChild = await api('/api/disk/scan?path=%2Fproc%2Fself');
  assert.equal(blockedChild.res.status, 400);

  const blockedSys = await api('/api/disk/scan?path=%2Fsys%2Fkernel');
  assert.equal(blockedSys.res.status, 400);

  // Barras duplicadas não podem burlar o bloqueio.
  const blockedDoubleSlash = await api('/api/disk/scan?path=%2F%2Fproc');
  assert.equal(blockedDoubleSlash.res.status, 400);
});

test('lista de units instaladas separa serviço parado de unit ausente', async () => {
  const { installedUnits, parseUnitFiles } = require('../modules/systemctl');

  const fake = async () => ({
    stdout: [
      'UNIT FILE STATE PRESET',
      'ssh.service enabled enabled',
      'xrdp.service disabled enabled',
      'multi-user.target enabled',
      '3 unit files listed.'
    ].join('\n')
  });

  const installed = await installedUnits('service', fake);
  assert.ok(installed.has('ssh.service'));
  assert.ok(installed.has('xrdp.service'), 'unit parada continua instalada');
  assert.equal(installed.has('multi-user.target'), false);
  assert.equal(parseUnitFiles('').size, 0);

  const noSystemd = async () => {
    const err = new Error('spawn systemctl ENOENT');
    err.stderr = 'System has not been booted with systemd as init system (PID 1).';
    throw err;
  };
  assert.equal(await installedUnits('service', noSystemd), null);
});

test('acesso remoto só marca como instalado o que existe ou está rodando', async () => {
  const { collectService, SERVICES } = require('../modules/remote-access')._internals;
  const parado = { unitState: async () => 'inactive', isRunning: async () => false };
  const semNada = { unitState: async () => 'unknown', isRunning: async () => false };

  // Sem systemd (null) e sem processo, não está instalado.
  const semSystemd = await collectService(SERVICES.xrdp, null, semNada);
  assert.equal(semSystemd.installed, false);
  assert.equal(semSystemd.running, false);

  // Unit ausente da lista de unit files continua "não instalado",
  // mesmo que `is-active` respondesse "inactive" para ela.
  const ausente = await collectService(SERVICES.xrdp, new Set(['ssh.service']), parado);
  assert.equal(ausente.installed, false);

  // Unit instalada e parada aparece como instalada e não rodando.
  const instalado = await collectService(SERVICES.xrdp, new Set(['xrdp.service']), parado);
  assert.equal(instalado.installed, true);
  assert.equal(instalado.running, false);
  assert.equal(instalado.state, 'inactive');

  // O nome curto também casa com a lista de unit files.
  const nomeCurto = await collectService(SERVICES.xrdp, new Set(['xrdp']), parado);
  assert.equal(nomeCurto.installed, true);

  // Processo vivo sem unit também conta como instalado.
  const emExecucao = await collectService(SERVICES.vnc, new Set(), {
    unitState: async () => 'unknown',
    isRunning: async () => true
  });
  assert.equal(emExecucao.installed, true);
  assert.equal(emExecucao.running, true);
});

test('memória e acesso remoto expõem o formato esperado', async () => {
  const memory = await api('/api/memory');
  assert.equal(memory.res.status, 200);
  assert.equal(typeof memory.json.mem.usagePercent, 'number');

  const remote = await api('/api/remote-access/status');
  assert.equal(remote.res.status, 200);
  for (const key of ['ssh', 'xrdp', 'vnc', 'novnc']) {
    assert.ok(remote.json.services[key], `serviço ${key} ausente`);
    assert.equal(typeof remote.json.services[key].running, 'boolean');
    assert.equal(typeof remote.json.services[key].installed, 'boolean');
  }

  const badService = await api('/api/remote-access/telnet/action', {
    method: 'POST',
    body: { action: 'start' }
  });
  assert.equal(badService.res.status, 404);

  const badAction = await api('/api/remote-access/ssh/action', {
    method: 'POST',
    body: { action: 'explode' }
  });
  assert.equal(badAction.res.status, 400);
});

test('parser de serviços aceita saída moderna e de systemd antigo', () => {
  const { parseServiceList } = require('../modules/system')._internals;

  const modern = parseServiceList([
    'ssh.service loaded active running OpenBSD Secure Shell server',
    'cron.service loaded failed failed Regular background program processing daemon',
    'multi-user.target loaded active active Multi-User System'
  ].join('\n') + '\n');

  assert.equal(modern.size, 2);
  assert.equal(modern.get('ssh.service').active, 'active');
  assert.equal(modern.get('cron.service').active, 'failed');
  assert.equal(modern.get('ssh.service').description, 'OpenBSD Secure Shell server');

  const legacy = parseServiceList([
    'UNIT LOAD ACTIVE SUB DESCRIPTION',
    '● ssh.service loaded active running OpenBSD Secure Shell server',
    '  cron.service loaded failed failed Regular background program processing daemon',
    '  systemd-journald.service loaded active running Journal Service',
    '',
    '3 loaded units listed. Pass --all to see loaded but inactive units, too.',
    'To show all installed unit files use systemctl list-unit-files.'
  ].join('\n'));

  assert.equal(legacy.size, 3);
  assert.equal(legacy.get('ssh.service').active, 'active');
  assert.equal(legacy.get('cron.service').active, 'failed');
  assert.ok(legacy.get('systemd-journald.service'));
});

test('fallback sem --plain funciona e mescla serviços em falha', async () => {
  const {
    parseServiceList,
    listServiceUnits,
    listFailedUnits,
    mergeFailedServices
  } = require('../modules/system')._internals;

  const calls = [];
  const legacySystemctl = async (args) => {
    calls.push(args.join(' '));
    if (args.includes('--plain')) {
      const err = new Error('Command failed: systemctl');
      err.stderr = "systemctl: unrecognized option '--plain'";
      throw err;
    }
    return { stdout: 'ssh.service loaded active running OpenBSD Secure Shell server\n' };
  };

  const main = await listServiceUnits(legacySystemctl);
  assert.equal(main.unavailable, false);
  assert.match(main.stdout, /ssh\.service/);
  assert.equal(calls.length, 2, 'deve tentar --plain e cair para a variante antiga');
  assert.ok(!calls[1].includes('--plain'));

  const failedOutput = await listFailedUnits(legacySystemctl);
  assert.match(failedOutput, /ssh\.service/);

  const services = parseServiceList(main.stdout);
  mergeFailedServices(services, 'cron.service loaded failed failed Cron\n');
  assert.equal(services.get('cron.service').active, 'failed');

  mergeFailedServices(services, 'ssh.service loaded failed failed SSH\n');
  assert.equal(services.get('ssh.service').active, 'failed');
  assert.equal(services.get('ssh.service').sub, 'failed');

  const noSystemd = async () => {
    const err = new Error('spawn systemctl ENOENT');
    err.stderr = 'System has not been booted with systemd as init system (PID 1).';
    throw err;
  };
  const missing = await listServiceUnits(noSystemd);
  assert.equal(missing.unavailable, true);
});
