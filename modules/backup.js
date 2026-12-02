const express = require('express');
const { spawn } = require('child_process');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const cron = require('node-cron');
const router = express.Router();

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..');
const BACKUP_ROOT = process.env.BACKUP_DIR || '/var/backups/linux-monitor';
const BACKUP_SOURCES = (process.env.BACKUP_PATHS || '/etc,/home')
  .split(',')
  .map(item => item.trim())
  .filter(Boolean);
const RETENTION_COUNT = Number(process.env.BACKUP_RETENTION);
const RETENTION_KEEP = Number.isInteger(RETENTION_COUNT) && RETENTION_COUNT >= 0 ? RETENTION_COUNT : 10;
const MIN_FREE_MB = Number(process.env.BACKUP_MIN_FREE_MB) || 512;

const STATE_FILE = path.join(DATA_DIR, 'backup-state.json');
const SCHEDULE_FILE = path.join(DATA_DIR, 'backup-schedule.json');
const SHARES_FILE = path.join(DATA_DIR, 'backup-shares.json');
const CRED_DIR = path.join(DATA_DIR, 'smb-credentials');
const SMB_ROOT = process.env.SMB_ROOT || '/mnt/smb';
const SMB_NAME_RE = /^[A-Za-z0-9._-]+$/;
const HISTORY_LIMIT = 20;

let state = loadState();
const scheduledTasks = new Map();

reconcileState();
registerSchedules();

// Monta automaticamente os shares marcados para isso, sem travar o boot do painel.
const autoMountTimer = setTimeout(() => {
  autoMountShares().catch(err => console.error(`[backup] Falha no auto-mount SMB: ${err.message}`));
}, 3000);
if (typeof autoMountTimer.unref === 'function') autoMountTimer.unref();

/* ==========================================================================
 * Estado persistido do backup
 * ========================================================================== */

function emptyState() {
  return {
    running: false,
    phase: null,
    pid: null,
    name: null,
    file: null,
    destination: null,
    startedAt: null,
    totalSize: null,
    scheduleId: null,
    triggeredBy: null,
    error: null,
    history: []
  };
}

function loadState() {
  try {
    const data = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
    return { ...emptyState(), ...data, history: Array.isArray(data.history) ? data.history : [] };
  } catch {
    return emptyState();
  }
}

function saveState() {
  writeJsonAtomic(STATE_FILE, state, 0o600);
}

function writeJsonAtomic(file, data, mode = 0o600) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode });
  fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, file);
}

function isProcessAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function reconcileState() {
  if (!state.running) return;

  if (isProcessAlive(state.pid)) {
    console.log(`[backup] Retomando acompanhamento do backup em execução (PID ${state.pid})`);
    return;
  }

  const interrupted = {
    ...state,
    running: false,
    phase: null,
    error: 'Backup interrompido (processo não está mais em execução)'
  };
  interrupted.history = [
    {
      id: Date.now().toString(),
      name: state.name,
      file: state.file,
      destination: state.destination,
      status: 'interrupted',
      size: fileSizeSafe(state.file),
      duration: state.startedAt ? Math.floor((Date.now() - state.startedAt) / 1000) : 0,
      checksum: null,
      verified: false,
      error: interrupted.error,
      scheduleId: state.scheduleId,
      triggeredBy: state.triggeredBy,
      startedAt: state.startedAt,
      finishedAt: new Date().toISOString()
    },
    ...interrupted.history
  ].slice(0, HISTORY_LIMIT);
  state = interrupted;
  saveState();
}

function pushHistory(entry) {
  state.history = [entry, ...(state.history || [])].slice(0, HISTORY_LIMIT);
}

function fileSizeSafe(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

/* ==========================================================================
 * Utilidades de arquivo e formatação
 * ========================================================================== */

async function ensureDir(dir, mode = 0o700) {
  await fsp.mkdir(dir, { recursive: true, mode });
  try {
    await fsp.chmod(dir, mode);
  } catch {
    // Ignorar (pode ser um mount SMB sem permissão de chmod)
  }
}

function slugify(value) {
  return String(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'valor';
}

function formatSize(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function runCommand(command, args, { timeoutMs = 0 } = {}) {
  return new Promise(resolve => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;

    const finish = result => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignorar
        }
        finish({ code: -1, stdout, stderr: stderr || 'Tempo limite excedido' });
      }, timeoutMs);
    }

    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', err => finish({ code: -1, stdout, stderr: err.message }));
    child.on('close', code => finish({ code, stdout, stderr }));
  });
}

/**
 * Resolve um nome de arquivo dentro de um diretório, bloqueando traversal e symlinks.
 */
function resolveInside(dir, name) {
  if (typeof name !== 'string' || !name || path.basename(name) !== name) {
    return null;
  }

  const base = path.resolve(dir);
  const target = path.resolve(base, name);
  if (target !== base && !target.startsWith(base + path.sep)) {
    return null;
  }

  try {
    const real = fs.realpathSync(target);
    if (!real.startsWith(base + path.sep)) {
      return null;
    }
  } catch {
    // Arquivo ainda não existe: o caminho normalizado já foi validado.
  }

  return target;
}

/* ==========================================================================
 * Destinos (local + compartilhamentos SMB montados)
 * ========================================================================== */

function getDestinations() {
  const destinations = [
    {
      id: 'local',
      path: BACKUP_ROOT,
      label: `Backup Local (${BACKUP_ROOT})`,
      type: 'local',
      available: true
    }
  ];

  for (const share of loadShares()) {
    if (!isMounted(share.mountpoint)) continue;
    destinations.push({
      id: `smb:${share.id}`,
      path: share.mountpoint,
      label: `SMB ${share.name} (//${share.server}/${share.share})`,
      type: 'smb',
      available: true
    });
  }

  return destinations;
}

function resolveDestination(requested) {
  const wanted = path.resolve(String(requested || BACKUP_ROOT));
  return getDestinations().find(dest => path.resolve(dest.path) === wanted) || null;
}

async function ensureFreeSpace(destination) {
  if (typeof fsp.statfs !== 'function') return null;
  try {
    const stats = await fsp.statfs(destination);
    const freeMb = (stats.bavail * stats.bsize) / (1024 * 1024);
    if (freeMb < MIN_FREE_MB) {
      const err = new Error(
        `Espaço livre insuficiente em ${destination}: ${Math.round(freeMb)} MB (mínimo ${MIN_FREE_MB} MB)`
      );
      err.statusCode = 507;
      throw err;
    }
    return Math.round(freeMb);
  } catch (err) {
    if (err.statusCode) throw err;
    return null;
  }
}

function listBackups(destination) {
  const dir = destination || BACKUP_ROOT;
  if (!fs.existsSync(dir)) return [];

  return fs
    .readdirSync(dir)
    .filter(name => name.endsWith('.tar.gz'))
    .map(name => {
      const stats = fs.statSync(path.join(dir, name));
      return {
        name,
        size: stats.size,
        sizeFormatted: formatSize(stats.size),
        created: new Date(stats.mtimeMs).toISOString()
      };
    })
    .sort((a, b) => new Date(b.created) - new Date(a.created));
}

async function applyRetention(destination) {
  if (!RETENTION_KEEP) return [];

  const dir = destination || BACKUP_ROOT;
  const files = listBackups(dir).filter(item => item.name.startsWith('linux-monitor-'));
  const expired = files.slice(RETENTION_KEEP);
  const removed = [];

  for (const item of expired) {
    try {
      await fsp.unlink(path.join(dir, item.name));
      await fsp.rm(path.join(dir, `${item.name}.sha256`), { force: true });
      removed.push(item.name);
    } catch (err) {
      console.error(`[backup] Falha ao remover backup antigo ${item.name}: ${err.message}`);
    }
  }

  return removed;
}

/* ==========================================================================
 * Execução do backup
 * ========================================================================== */

function systemInfo() {
  let distro = 'unknown';
  let version = 'unknown';
  try {
    const osRelease = fs.readFileSync('/etc/os-release', 'utf-8');
    const pretty = osRelease.match(/^PRETTY_NAME="?([^"\n]+)"?$/m);
    const versionId = osRelease.match(/^VERSION_ID="?([^"\n]+)"?$/m);
    if (pretty) distro = pretty[1].split(' ')[0];
    if (versionId) version = versionId[1];
  } catch {
    // Mantém os padrões
  }

  return {
    hostname: os.hostname() || 'linux-monitor',
    distro: slugify(distro),
    version: slugify(version)
  };
}

function buildTarArgs(destination, backupFile) {
  const args = ['-czf', backupFile, '--exclude', destination, '--exclude', '*/.cache', '--exclude', '*/.local/share/Trash'];

  const excludedMounts = loadShares().map(share => share.mountpoint);
  for (const mount of excludedMounts) {
    if (!args.includes(mount)) args.push('--exclude', mount);
  }

  for (const source of BACKUP_SOURCES) {
    if (fs.existsSync(source)) args.push(source);
  }

  return args;
}

async function refreshTotalSize(sources) {
  if (!sources.length) return;
  const startedAt = state.startedAt;
  const result = await runCommand('du', ['-sbc', ...sources], { timeoutMs: 10 * 60 * 1000 });
  if (result.code !== 0) return;

  const lines = result.stdout.trim().split('\n');
  const total = parseInt(lines[lines.length - 1], 10);
  if (Number.isFinite(total) && total > 0 && state.running && state.startedAt === startedAt) {
    state.totalSize = total;
    saveState();
  }
}

function sendDownload(res, filePath, name) {
  res.download(filePath, name);
}

async function verifyArchive(file) {
  const result = await runCommand('tar', ['-tzf', file], { timeoutMs: 2 * 60 * 60 * 1000 });
  return { ok: result.code === 0, error: result.code === 0 ? null : (result.stderr || '').trim() };
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function startBackup({ destination, scheduleId = null, triggeredBy = 'manual' } = {}) {
  if (state.running && isProcessAlive(state.pid)) {
    const err = new Error('Um backup já está em execução');
    err.statusCode = 409;
    throw err;
  }

  // Estado anterior ficou preso (processo morto): libera antes de continuar.
  if (state.running) {
    state.running = false;
    state.phase = null;
  }

  const dest = resolveDestination(destination);
  if (!dest) {
    const err = new Error('Destino de backup inválido ou não montado');
    err.statusCode = 400;
    throw err;
  }

  const sources = BACKUP_SOURCES.filter(source => fs.existsSync(source));
  if (!sources.length) {
    const err = new Error(`Nenhum caminho válido para backup (${BACKUP_SOURCES.join(', ')})`);
    err.statusCode = 500;
    throw err;
  }

  if (dest.type === 'local') {
    await ensureDir(dest.path, 0o700);
  }
  await ensureFreeSpace(dest.path);

  const info = systemInfo();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `linux-monitor-${slugify(info.hostname)}-${info.distro}-${info.version}-${timestamp}.tar.gz`;
  const file = path.join(dest.path, name);

  const child = spawn('tar', buildTarArgs(dest.path, file), {
    stdio: ['ignore', 'ignore', 'pipe']
  });

  let stderrTail = '';
  child.stderr.on('data', chunk => {
    stderrTail = (stderrTail + chunk.toString()).slice(-4000);
  });

  state = {
    ...emptyState(),
    running: true,
    phase: 'compressing',
    pid: child.pid,
    name,
    file,
    destination: dest.path,
    startedAt: Date.now(),
    totalSize: null,
    scheduleId,
    triggeredBy
  };
  saveState();

  refreshTotalSize(sources).catch(() => {});

  child.on('error', err => {
    finishBackup({ code: -1, error: err.message }).catch(console.error);
  });

  child.on('close', (code, signal) => {
    finishBackup({ code, signal, stderr: stderrTail }).catch(console.error);
  });

  if (scheduleId) {
    updateSchedule(scheduleId, schedule => {
      schedule.lastRun = new Date().toISOString();
      schedule.lastStatus = 'executando';
    });
  }

  return statusPayload();
}

async function finishBackup({ code, signal, stderr = '', error = null }) {
  if (!state.running) return;

  const snapshot = { ...state };
  const cancelled = Boolean(state.cancelled);
  const duration = snapshot.startedAt ? Math.floor((Date.now() - snapshot.startedAt) / 1000) : 0;
  let status = 'success';
  let message = error;
  let checksum = null;
  let verified = false;
  let size = 0;
  let retired = [];

  if (cancelled) {
    status = 'cancelled';
    message = 'Backup cancelado pelo usuário';
  } else if (code !== 0) {
    status = 'failed';
    message = error || stderr || `tar terminou com código ${code}${signal ? ` (${signal})` : ''}`;
  }

  if (status === 'success') {
    state.phase = 'verifying';
    saveState();

    try {
      const check = await verifyArchive(snapshot.file);
      verified = check.ok;
      if (!check.ok) {
        status = 'failed';
        message = `Verificação do arquivo falhou: ${check.error || 'tar -tzf retornou erro'}`;
      } else {
        checksum = await sha256File(snapshot.file);
        await fsp.writeFile(`${snapshot.file}.sha256`, `${checksum}  ${snapshot.name}\n`, { mode: 0o600 });
        size = fileSizeSafe(snapshot.file);
        retired = await applyRetention(snapshot.destination);
      }
    } catch (err) {
      status = 'failed';
      message = `Falha ao verificar o backup: ${err.message}`;
    }
  }

  if (status !== 'success') {
    try {
      await fsp.unlink(snapshot.file);
    } catch {
      // Arquivo pode nem existir
    }
  }

  if (status === 'success') size = fileSizeSafe(snapshot.file);

  state = {
    ...state,
    running: false,
    phase: null,
    pid: null,
    file: status === 'success' ? snapshot.file : null,
    error: status === 'success' ? null : message
  };

  pushHistory({
    id: Date.now().toString(),
    name: snapshot.name,
    file: status === 'success' ? snapshot.file : null,
    destination: snapshot.destination,
    status,
    size,
    sizeFormatted: formatSize(size),
    duration,
    durationFormatted: formatDuration(duration),
    checksum,
    verified,
    error: message || null,
    retired,
    scheduleId: snapshot.scheduleId,
    triggeredBy: snapshot.triggeredBy,
    startedAt: snapshot.startedAt ? new Date(snapshot.startedAt).toISOString() : null,
    finishedAt: new Date().toISOString()
  });
  saveState();

  if (snapshot.scheduleId) {
    updateSchedule(snapshot.scheduleId, schedule => {
      schedule.lastRun = new Date().toISOString();
      schedule.lastStatus = status === 'success' ? 'sucesso' : status;
    });
  }

  console.log(`[backup] ${status}: ${snapshot.name}${message ? ` — ${message}` : ''}`);
}

async function cancelBackup() {
  if (!state.running || !state.pid) {
    return { cancelled: false, message: 'Nenhum backup em execução' };
  }

  state.cancelled = true;
  saveState();

  try {
    process.kill(state.pid, 'SIGTERM');
  } catch {
    // Processo já terminou
  }

  return { cancelled: true, message: 'Cancelamento solicitado; o arquivo parcial será removido' };
}

/* ==========================================================================
 * Status e rotas de backup
 * ========================================================================== */

function statusPayload() {
  const running = Boolean(state.running);
  const size = running ? fileSizeSafe(state.file) : 0;
  const elapsed = running && state.startedAt ? Math.floor((Date.now() - state.startedAt) / 1000) : 0;
  const percent = running && state.totalSize > 0 ? Math.min(99, Math.round((size / state.totalSize) * 100)) : null;

  return {
    success: true,
    running,
    phase: state.phase,
    name: state.name,
    file: state.file,
    destination: state.destination,
    startedAt: state.startedAt ? new Date(state.startedAt).toISOString() : null,
    scheduleId: state.scheduleId,
    triggeredBy: state.triggeredBy,
    size,
    sizeFormatted: formatSize(size),
    totalSize: state.totalSize,
    totalSizeFormatted: state.totalSize ? formatSize(state.totalSize) : null,
    percent,
    rate: elapsed > 0 ? size / elapsed : 0,
    rateFormatted: `${formatSize(elapsed > 0 ? size / elapsed : 0)}/s`,
    elapsed,
    elapsedFormatted: formatDuration(elapsed),
    error: state.error,
    lastResult: (state.history || [])[0] || null,
    history: (state.history || []).slice(0, 10)
  };
}

router.get('/status', (req, res) => {
  res.json(statusPayload());
});

router.get('/destinations', (req, res) => {
  res.json({ success: true, destinations: getDestinations() });
});

router.get('/list', (req, res) => {
  try {
    const dest = resolveDestination(req.query.destination);
    if (!dest) {
      return res.status(400).json({ success: false, error: 'Destino de backup inválido' });
    }

    const backups = listBackups(dest.path);
    res.json({ success: true, backups, total: backups.length, destination: dest.path });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/start', async (req, res) => {
  try {
    const payload = await startBackup({ destination: req.body?.destination, triggeredBy: 'manual' });
    res.json({ ...payload, message: `Backup iniciado: ${payload.name}` });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

router.post('/cancel', async (req, res) => {
  try {
    const result = await cancelBackup();
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/backups/:name', (req, res) => {
  const dest = resolveDestination(req.query.destination);
  if (!dest) return res.status(400).json({ success: false, error: 'Destino de backup inválido' });

  const filePath = resolveInside(dest.path, req.params.name);
  if (!filePath || !filePath.endsWith('.tar.gz') || !fs.existsSync(filePath)) {
    return res.status(404).json({ success: false, error: 'Backup não encontrado' });
  }

  sendDownload(res, filePath, req.params.name);
});

router.delete('/backups/:name', async (req, res) => {
  try {
    const dest = resolveDestination(req.query.destination);
    if (!dest) return res.status(400).json({ success: false, error: 'Destino de backup inválido' });

    const filePath = resolveInside(dest.path, req.params.name);
    if (!filePath || !filePath.endsWith('.tar.gz') || !fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, error: 'Backup não encontrado' });
    }

    await fsp.unlink(filePath);
    await fsp.rm(`${filePath}.sha256`, { force: true });
    res.json({ success: true, message: 'Backup removido' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.get('/status/:name', (req, res) => {
  const dest = resolveDestination(req.query.destination);
  if (!dest) return res.status(400).json({ success: false, error: 'Destino de backup inválido' });

  const filePath = resolveInside(dest.path, req.params.name);
  if (!filePath || !filePath.endsWith('.tar.gz') || !fs.existsSync(filePath)) {
    return res.json({ success: true, exists: false });
  }

  const stats = fs.statSync(filePath);
  res.json({
    success: true,
    exists: true,
    size: stats.size,
    sizeFormatted: formatSize(stats.size),
    created: new Date(stats.mtimeMs).toISOString()
  });
});

/* ==========================================================================
 * Agendamentos
 * ========================================================================== */

function loadSchedules() {
  try {
    const data = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf-8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function saveSchedules(schedules) {
  writeJsonAtomic(SCHEDULE_FILE, schedules, 0o600);
}

function normalizeCronExpression(value) {
  const raw = String(value || '').trim();
  const legacy = raw.match(/^(\d+),(\d+),(\d+)$/);
  if (legacy) {
    const [, dow, hour, minute] = legacy;
    return `${minute} ${hour} * * ${dow}`;
  }
  return raw;
}

function updateSchedule(id, updater) {
  const schedules = loadSchedules();
  const schedule = schedules.find(item => item.id === id);
  if (!schedule) return;

  updater(schedule);
  saveSchedules(schedules);
  refreshSchedulerStates();
}

function refreshSchedulerStates() {
  // Descarta timers de agendamentos que não existem mais.
  const schedules = loadSchedules();
  for (const [id, task] of scheduledTasks) {
    if (!schedules.some(item => item.id === id)) {
      task.stop();
      scheduledTasks.delete(id);
    }
  }
}

function stopSchedulers() {
  for (const task of scheduledTasks.values()) {
    try {
      task.stop();
    } catch {
      // Ignorar
    }
  }
  scheduledTasks.clear();
}

function registerSchedules() {
  for (const task of scheduledTasks.values()) {
    try {
      task.stop();
    } catch {
      // Ignorar
    }
  }
  scheduledTasks.clear();

  const schedules = loadSchedules();
  let migrated = false;

  for (const schedule of schedules) {
    const normalized = normalizeCronExpression(schedule.cronExpression);
    if (normalized !== schedule.cronExpression) {
      schedule.cronExpression = normalized;
      migrated = true;
    }

    if (!schedule.enabled || !cron.validate(normalized)) continue;

    try {
      const task = cron.schedule(normalized, () => {
        runScheduledBackup(schedule.id).catch(err => {
          console.error(`[backup] Falha no agendamento ${schedule.name}: ${err.message}`);
        });
      });
      scheduledTasks.set(schedule.id, task);
    } catch (err) {
      console.error(`[backup] Agendamento inválido (${schedule.name}): ${err.message}`);
    }
  }

  if (migrated) saveSchedules(schedules);
  refreshSchedulerStates();
  return schedules;
}

async function runScheduledBackup(scheduleId) {
  const schedule = loadSchedules().find(item => item.id === scheduleId);
  if (!schedule || !schedule.enabled) return;

  if (state.running) {
    updateSchedule(scheduleId, item => {
      item.lastStatus = 'ignorado (backup em andamento)';
    });
    return;
  }

  try {
    await startBackup({
      destination: schedule.destination || BACKUP_ROOT,
      scheduleId: schedule.id,
      triggeredBy: 'schedule'
    });
  } catch (err) {
    updateSchedule(scheduleId, item => {
      item.lastRun = new Date().toISOString();
      item.lastStatus = `erro: ${err.message}`;
    });
  }
}

function publicSchedule(schedule) {
  return {
    id: schedule.id,
    name: schedule.name,
    cronExpression: normalizeCronExpression(schedule.cronExpression),
    destination: schedule.destination || BACKUP_ROOT,
    enabled: schedule.enabled !== false,
    createdAt: schedule.createdAt || null,
    lastRun: schedule.lastRun || null,
    lastStatus: schedule.lastStatus || null
  };
}

function validateSchedulePayload(body = {}) {
  const name = String(body.name || '').trim();
  const expression = normalizeCronExpression(body.cronExpression);
  const destination = String(body.destination || BACKUP_ROOT).trim();

  if (!name) return { error: 'Nome é obrigatório' };
  if (!expression) return { error: 'Expressão cron é obrigatória' };
  if (!cron.validate(expression)) {
    return { error: 'Expressão cron inválida. Use o formato "minuto hora dia mês dia-da-semana"' };
  }
  if (!resolveDestination(destination)) {
    return { error: 'Destino do agendamento inválido ou não montado' };
  }

  return { schedule: { name, cronExpression: expression, destination, enabled: body.enabled !== false } };
}

router.get('/schedule', (req, res) => {
  try {
    const schedules = loadSchedules().map(publicSchedule);
    res.json({ success: true, schedules, total: schedules.length });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/schedule', (req, res) => {
  try {
    const parsed = validateSchedulePayload(req.body);
    if (parsed.error) return res.status(400).json({ success: false, error: parsed.error });

    const schedules = loadSchedules();
    const schedule = {
      id: Date.now().toString(),
      ...parsed.schedule,
      createdAt: new Date().toISOString(),
      lastRun: null,
      lastStatus: null
    };

    schedules.push(schedule);
    saveSchedules(schedules);
    registerSchedules();

    res.json({ success: true, schedule: publicSchedule(schedule), message: `Agendamento "${schedule.name}" criado` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.put('/schedule/:id', (req, res) => {
  try {
    const schedules = loadSchedules();
    const schedule = schedules.find(item => item.id === req.params.id);
    if (!schedule) return res.status(404).json({ success: false, error: 'Agendamento não encontrado' });

    const parsed = validateSchedulePayload(req.body);
    if (parsed.error) return res.status(400).json({ success: false, error: parsed.error });

    Object.assign(schedule, parsed.schedule);
    saveSchedules(schedules);
    registerSchedules();

    res.json({ success: true, schedule: publicSchedule(schedule), message: `Agendamento "${schedule.name}" atualizado` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/schedule/:id/toggle', (req, res) => {
  try {
    const schedules = loadSchedules();
    const schedule = schedules.find(item => item.id === req.params.id);
    if (!schedule) return res.status(404).json({ success: false, error: 'Agendamento não encontrado' });

    schedule.enabled = !schedule.enabled;
    saveSchedules(schedules);
    registerSchedules();

    res.json({
      success: true,
      schedule: publicSchedule(schedule),
      message: schedule.enabled ? 'Agendamento ativado' : 'Agendamento pausado'
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.delete('/schedule/:id', (req, res) => {
  try {
    const schedules = loadSchedules();
    const index = schedules.findIndex(item => item.id === req.params.id);
    if (index === -1) return res.status(404).json({ success: false, error: 'Agendamento não encontrado' });

    const [removed] = schedules.splice(index, 1);
    saveSchedules(schedules);
    registerSchedules();

    res.json({ success: true, message: `Agendamento "${removed.name}" removido` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/* ==========================================================================
 * Compartilhamentos SMB
 * ========================================================================== */

function loadShares() {
  try {
    const data = JSON.parse(fs.readFileSync(SHARES_FILE, 'utf-8'));
    if (!Array.isArray(data)) return [];

    let migrated = false;
    for (const share of data) {
      if (typeof share.password === 'string') {
        writeCredentialFile(share.id, share);
        delete share.password;
        migrated = true;
      }
    }
    if (migrated) saveShares(data);

    return data;
  } catch {
    return [];
  }
}

function saveShares(shares) {
  writeJsonAtomic(SHARES_FILE, shares, 0o600);
}

function credentialPath(id) {
  return path.join(CRED_DIR, `${id}.cred`);
}

function writeCredentialFile(id, share) {
  fs.mkdirSync(CRED_DIR, { recursive: true, mode: 0o700 });
  const lines = [`username=${share.username || ''}`, `password=${share.password || ''}`];
  if (share.domain) lines.push(`domain=${share.domain}`);
  fs.writeFileSync(credentialPath(id), `${lines.join('\n')}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(credentialPath(id), 0o600);
  } catch {
    // Ignorar
  }
}

function removeCredentialFile(id) {
  try {
    fs.unlinkSync(credentialPath(id));
  } catch {
    // Ignorar
  }
}

function hasCredentialFile(id) {
  return fs.existsSync(credentialPath(id));
}

function cifsAvailable() {
  return ['/sbin/mount.cifs', '/usr/sbin/mount.cifs', '/bin/mount.cifs', '/usr/bin/mount.cifs']
    .some(binary => fs.existsSync(binary));
}

function toPublicShare(share) {
  return {
    id: share.id,
    name: share.name,
    server: share.server,
    share: share.share,
    username: share.username,
    domain: share.domain || '',
    mountpoint: share.mountpoint,
    autoMount: share.autoMount !== false,
    hasPassword: hasCredentialFile(share.id),
    mounted: isMounted(share.mountpoint)
  };
}

function normalizeSharePayload(body = {}) {
  const name = String(body.name || '').trim();
  const server = String(body.server || '').trim();
  const shareName = String(body.share || '').trim();
  const username = String(body.username || '').trim();
  const password = typeof body.password === 'string' ? body.password : '';
  const domain = String(body.domain || '').trim();
  let mountpoint = String(body.mountpoint || '').trim();

  if (!name) return { error: 'Informe um nome para o compartilhamento' };
  if (!server) return { error: 'Informe o servidor SMB (IP ou hostname)' };
  if (!SMB_NAME_RE.test(server)) {
    return { error: 'Servidor inválido. Use apenas letras, números, ponto, hífen e underline' };
  }
  if (!shareName) return { error: 'Informe o nome do compartilhamento (share)' };
  if (!SMB_NAME_RE.test(shareName)) {
    return { error: 'Compartilhamento inválido. Use apenas letras, números, ponto, hífen e underline' };
  }
  if (!username) return { error: 'Informe o usuário de conexão' };
  if (domain && !SMB_NAME_RE.test(domain)) return { error: 'Domínio inválido' };

  if (!mountpoint) mountpoint = path.posix.join(SMB_ROOT, slugify(name));
  if (!mountpoint.startsWith('/') || mountpoint.includes('..')) {
    return { error: 'Ponto de montagem deve ser um caminho absoluto (ex: /mnt/smb/backup)' };
  }
  mountpoint = path.posix.normalize(mountpoint);

  return {
    share: {
      name,
      server,
      share: shareName,
      username,
      password,
      domain,
      mountpoint,
      autoMount: body.autoMount !== false
    }
  };
}

function mountpointInUse(shares, mountpoint, ignoreId) {
  return shares.some(item => item.id !== ignoreId && item.mountpoint === mountpoint);
}

function isMounted(mountpoint) {
  try {
    const mounts = fs.readFileSync('/proc/mounts', 'utf-8').split('\n');
    return mounts.some(line => line.split(' ')[1] === mountpoint);
  } catch {
    return false;
  }
}

async function mountShare(share) {
  if (isMounted(share.mountpoint)) return;
  if (!cifsAvailable()) {
    throw new Error('mount.cifs não encontrado. Instale o pacote cifs-utils no servidor.');
  }

  fs.mkdirSync(share.mountpoint, { recursive: true });
  const credFile = credentialPath(share.id);
  if (!fs.existsSync(credFile)) writeCredentialFile(share.id, share);

  const result = await runCommand('mount', [
    '-t', 'cifs',
    `//${share.server}/${share.share}`,
    share.mountpoint,
    '-o', `credentials=${credFile},iocharset=utf8`
  ]);

  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout || '').trim();
    throw new Error(
      detail || `Falha ao montar //${share.server}/${share.share} (código ${result.code}). Verifique as credenciais.`
    );
  }
}

async function unmountShare(share) {
  if (!isMounted(share.mountpoint)) return;

  let result = await runCommand('umount', [share.mountpoint]);
  if (result.code !== 0) result = await runCommand('umount', ['-l', share.mountpoint]);
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout || '').trim();
    throw new Error(detail || `Falha ao desmontar ${share.mountpoint}`);
  }
}

async function autoMountShares() {
  const shares = loadShares().filter(share => share.autoMount !== false && !isMounted(share.mountpoint));
  for (const share of shares) {
    try {
      await mountShare(share);
      console.log(`[backup] Share SMB montado no boot: ${share.name} (${share.mountpoint})`);
    } catch (err) {
      console.error(`[backup] Não foi possível montar ${share.name}: ${err.message}`);
    }
  }
}

router.get('/shares', (req, res) => {
  try {
    const shares = loadShares().map(toPublicShare);
    res.json({ success: true, shares, total: shares.length, cifsAvailable: cifsAvailable() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/shares', async (req, res) => {
  try {
    const parsed = normalizeSharePayload(req.body);
    if (parsed.error) return res.status(400).json({ success: false, error: parsed.error });

    const shares = loadShares();
    if (mountpointInUse(shares, parsed.share.mountpoint)) {
      return res.status(409).json({
        success: false,
        error: `Já existe um compartilhamento usando o ponto de montagem ${parsed.share.mountpoint}`
      });
    }

    const share = { id: Date.now().toString(), ...parsed.share };
    writeCredentialFile(share.id, share);
    delete share.password;
    shares.push(share);
    saveShares(shares);

    let mountError = null;
    if (req.body?.mountNow) {
      try {
        await mountShare({ ...share, password: req.body.password });
      } catch (err) {
        mountError = err.message;
      }
    }

    res.json({
      success: true,
      share: toPublicShare(share),
      mountError,
      message: mountError
        ? `Compartilhamento "${share.name}" salvo, mas não foi possível montar`
        : `Compartilhamento "${share.name}" salvo`
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.put('/shares/:id', async (req, res) => {
  try {
    const shares = loadShares();
    const share = shares.find(item => item.id === req.params.id);
    if (!share) return res.status(404).json({ success: false, error: 'Compartilhamento não encontrado' });

    const parsed = normalizeSharePayload(req.body);
    if (parsed.error) return res.status(400).json({ success: false, error: parsed.error });

    if (mountpointInUse(shares, parsed.share.mountpoint, share.id)) {
      return res.status(409).json({
        success: false,
        error: `Já existe um compartilhamento usando o ponto de montagem ${parsed.share.mountpoint}`
      });
    }

    const wasMounted = isMounted(share.mountpoint);
    let unmountError = null;
    if (wasMounted) {
      try {
        await unmountShare(share);
      } catch (err) {
        unmountError = err.message;
      }
    }

    Object.assign(share, parsed.share);
    if (!req.body?.password) {
      // Mantém a senha atual gravada no arquivo de credenciais.
      const current = fs.existsSync(credentialPath(share.id))
        ? fs.readFileSync(credentialPath(share.id), 'utf-8').match(/^password=(.*)$/m)
        : null;
      share.password = current ? current[1] : '';
    }
    writeCredentialFile(share.id, share);
    delete share.password;
    saveShares(shares);

    let mountError = null;
    const shouldMount = wasMounted || req.body?.mountNow;
    if (shouldMount && !unmountError) {
      try {
        await mountShare(share);
      } catch (err) {
        mountError = err.message;
      }
    }

    res.json({
      success: true,
      share: toPublicShare(share),
      mountError,
      unmountError,
      message: `Compartilhamento "${share.name}" atualizado`
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.delete('/shares/:id', async (req, res) => {
  try {
    const shares = loadShares();
    const index = shares.findIndex(item => item.id === req.params.id);
    if (index === -1) return res.status(404).json({ success: false, error: 'Compartilhamento não encontrado' });

    const [removed] = shares.splice(index, 1);
    let unmountError = null;
    if (isMounted(removed.mountpoint)) {
      try {
        await unmountShare(removed);
      } catch (err) {
        unmountError = err.message;
      }
    }

    removeCredentialFile(removed.id);
    saveShares(shares);

    res.json({
      success: true,
      unmountError,
      message: `Compartilhamento "${removed.name}" removido`
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/shares/:id/mount', async (req, res) => {
  try {
    const share = loadShares().find(item => item.id === req.params.id);
    if (!share) return res.status(404).json({ success: false, error: 'Compartilhamento não encontrado' });

    await mountShare(share);
    res.json({
      success: true,
      share: toPublicShare(share),
      message: `Compartilhamento "${share.name}" montado em ${share.mountpoint}`
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/shares/:id/unmount', async (req, res) => {
  try {
    const share = loadShares().find(item => item.id === req.params.id);
    if (!share) return res.status(404).json({ success: false, error: 'Compartilhamento não encontrado' });

    await unmountShare(share);
    res.json({
      success: true,
      share: toPublicShare(share),
      message: `Compartilhamento "${share.name}" desmontado`
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = {
  register(app) {
    app.use('/api/backup', router);
  },
  router,
  // Expostos para testes e para outros módulos
  _internals: {
    startBackup,
    statusPayload,
    registerSchedules,
    stopSchedulers,
    loadSchedules,
    normalizeCronExpression,
    resolveInside,
    getDestinations,
    listBackups,
    BACKUP_ROOT,
    RETENTION_KEEP
  }
};
