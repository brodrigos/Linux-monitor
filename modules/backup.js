const express = require('express');
const { execSync, exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const router = express.Router();

const SCHEDULE_PATH = path.join(__dirname, '..', '..', 'backup-schedule.json');

// Estado global para backup em andamento
let backupRunning = false;
let currentBackupPid = null;
let currentBackupFile = null;
let backupStartTime = null;
let currentBackupScheduleId = null;

/**
 * Configuração de backup
 */
function getBackupConfig() {
  return {
    mount_point: process.env.BACKUP_MOUNT || '/mnt/synology_backup',
    nas_ip: '192.168.1.130'
  };
}

/**
 * Garante que o diretório de backup existe
 */
function ensureNasMounted(targetDir) {
  try {
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
  } catch (err) {
    // Silencia erros de montagem
  }
}

/**
 * Carrega agendamentos de backup
 */
function loadSchedules() {
  try {
    if (fs.existsSync(SCHEDULE_PATH)) {
      const data = fs.readFileSync(SCHEDULE_PATH, 'utf-8');
      return JSON.parse(data);
    }
  } catch (err) {
    // Silencia erros
  }
  return [];
}

/**
 * Salva agendamentos de backup
 */
function saveSchedules(schedules) {
  try {
    fs.writeFileSync(SCHEDULE_PATH, JSON.stringify(schedules, null, 2), 'utf-8');
  } catch (err) {
    // Silencia erros
  }
}

/**
 * Analisa expressões cron simples
 */
function parseCronSimple(expr) {
  const parts = (expr || '').trim().split(/\s+/);
  const minute = parts[1] ? parts[1].split(',').map(n => parseInt(n, 10)) : [0];
  const hour = parts[2] ? parts[2].split(',').map(n => parseInt(n, 10)) : [0];
  const dayOfWeek = parts[3] ? parts[3].split(',').map(n => parseInt(n, 10)) : [0];
  return { minute, hour, dayOfWeek };
}

/**
 * Verifica se uma schedule deve rodar no minuto atual
 */
function shouldRunSchedule(cronExpr, now = new Date()) {
  const { minute, hour, dayOfWeek } = parseCronSimple(cronExpr);
  const currentMinute = now.getMinutes();
  const currentHour = now.getHours();
  const currentDay = now.getDay();
  return (
    minute.includes(currentMinute) &&
    hour.includes(currentHour) &&
    dayOfWeek.includes(currentDay)
  );
}

/**
 * Gera nome de arquivo de backup
 */
function generateBackupFilename(targetDir) {
  const hostname = execSync('hostname', { encoding: 'utf-8' }).trim();
  const distro = execSync('cat /etc/os-release 2>/dev/null | grep "^ID=" | cut -d= -f2', { encoding: 'utf-8' }).trim() || 'linux';
  const release = execSync('cat /etc/os-release 2>/dev/null | grep "^VERSION_ID=" | cut -d= -f2 | tr -d "\\"', { encoding: 'utf-8' }).trim() || 'unknown';
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeHostname = hostname.replace(/[^\w]/g, '_');
  const fileName = `${safeHostname}_${distro}_${release}_${timestamp}.tar.gz`;
  const fullPath = path.join(targetDir, fileName);
  return { fileName, fullPath };
}

/**
 * Executa backup agendado
 */
function runScheduledBackup() {
  if (backupRunning) return;

  const schedules = loadSchedules();
  const now = new Date();

  schedules.forEach(async (sched) => {
    if (!sched.enabled) return;
    if (!shouldRunSchedule(sched.cronExpression, now)) return;

    // Verifica se já foi executado neste minuto
    const lastRun = sched.lastRun ? new Date(sched.lastRun) : null;
    if (lastRun && (now - lastRun) < 60000) return;

    try {
      const config = getBackupConfig();
      const targetDir = config.mount_point || config.nas_ip ? `/mnt/${config.nas_ip}/backups` : '/tmp/backups';
      ensureNasMounted(targetDir);

      const { fileName, fullPath } = generateBackupFilename(targetDir);
      const exclusions = [
        '--exclude=/proc/*',
        '--exclude=/sys/*',
        '--exclude=/dev/*',
        '--exclude=/run/*',
        '--exclude=/tmp/*',
        '--exclude=/var/cache/*',
        '--exclude=/var/tmp/*',
        '--exclude=/swap*',
        '--exclude=node_modules',
        '--exclude=*.log',
        '--exclude=*.pid'
      ].join(' ');

      const command = `tar czf ${fullPath} ${exclusions} -- / 2>/dev/null`;

      backupRunning = true;
      backupStartTime = Date.now();
      currentBackupFile = fullPath;
      currentBackupScheduleId = sched.id;

      const proc = exec(command, (err, stdout, stderr) => {
        backupRunning = false;
        currentBackupPid = null;
        currentBackupFile = null;
        sched.lastRun = new Date().toISOString();
        saveSchedules(schedules);
      });

      currentBackupPid = proc.pid;
    } catch (err) {
      // Silencia erros
    }
  });
}

/**
 * GET /api/backup/list — Lista backups existentes
 */
router.get('/api/backup/list', (req, res) => {
  try {
    const { targetDir } = req.query;
    const config = getBackupConfig();
    const dir = targetDir || (config.mount_point || '/mnt/synology_backup');
    ensureNasMounted(dir);

    const files = [];
    try {
      const lsOutput = execSync(`ls -la "${dir}" 2>/dev/null || echo ""`, { encoding: 'utf-8' });
      const lines = lsOutput.trim().split('\n').filter(Boolean).slice(1);
      const validExtensions = ['.tar.gz', '.tgz', '.zip'];

      lines.forEach(line => {
        const parts = line.split(/\s+/);
        if (parts.length >= 8) {
          const name = parts[7] || '';
          const ext = validExtensions.find(e => name.endsWith(e));
          if (ext) {
            const sizeStr = parts[4];
            files.push({
              name,
              size: parseInt(sizeStr, 10) || 0,
              permissions: parts[0],
              date: parts[5] + ' ' + parts[6]
            });
          }
        }
      });
    } catch (err) {
      // Silencia erros de listagem
    }

    res.json({ directory: dir, files });
  } catch (err) {
    res.json({ error: err.message, directory: '', files: [] });
  }
});

/**
 * GET /api/backup/destinations — Destinos de backup disponíveis
 */
router.get('/api/backup/destinations', (req, res) => {
  try {
    const destinations = [];

    // Verifica montagens
    try {
      const dfOutput = execSync('df -h 2>/dev/null || echo ""', { encoding: 'utf-8' });
      const lines = dfOutput.trim().split('\n').filter(Boolean).slice(1);

      lines.forEach(line => {
        const parts = line.split(/\s+/);
        if (parts.length >= 6) {
          const mountPoint = parts[5];
          const size = parts[1];
          const used = parts[2];
          const available = parts[3];
          const usePercent = parts[4];

          destinations.push({
            type: 'mount',
            path: mountPoint,
            size,
            used,
            available,
            usePercent
          });
        }
      });
    } catch {
      // Silencia erros
    }

    // Config NAS
    const config = getBackupConfig();
    destinations.push({
      type: 'nas',
      name: 'NAS',
      ip: config.nas_ip,
      mountPoint: config.mount_point,
      connected: true
    });

    // Backup local
    const localDir = '/tmp/linux-monitor-backups';
    ensureNasMounted(localDir);
    destinations.push({
      type: 'local',
      name: 'Local',
      path: localDir,
      size: 'N/A'
    });

    res.json({ destinations });
  } catch (err) {
    res.json({ error: err.message, destinations: [] });
  }
});

/**
 * POST /api/backup/start — Inicia backup
 */
router.post('/api/backup/start', async (req, res) => {
  try {
    if (backupRunning) {
      return res.json({ error: 'Backup já em andamento', success: false });
    }

    const { targetDir, filename } = req.body;
    const config = getBackupConfig();
    const finalDir = targetDir || (config.mount_point || '/mnt/synology_backup');

    ensureNasMounted(finalDir);

    const { fileName, fullPath } = filename
      ? { fileName: filename, fullPath: path.join(finalDir, filename) }
      : generateBackupFilename(finalDir);

    const exclusions = [
      '--exclude=/proc/*',
      '--exclude=/sys/*',
      '--exclude=/dev/*',
      '--exclude=/run/*',
      '--exclude=/tmp/*',
      '--exclude=/var/cache/*',
      '--exclude=/var/tmp/*',
      '--exclude=/swap*',
      '--exclude=node_modules',
      '--exclude=*.log',
      '--exclude=*.pid'
    ].join(' ');

    backupRunning = true;
    backupStartTime = Date.now();
    currentBackupFile = fullPath;

    const command = `tar czf ${fullPath} ${exclusions} -- / 2>/dev/null`;

    const proc = exec(command, (err, stdout, stderr) => {
      backupRunning = false;
      currentBackupPid = null;
      currentBackupFile = null;
    });

    currentBackupPid = proc.pid;

    res.json({
      success: true,
      fileName,
      path: fullPath,
      message: 'Backup iniciado'
    });
  } catch (err) {
    backupRunning = false;
    res.json({ error: err.message, success: false });
  }
});

/**
 * GET /api/backup/status — Status do backup atual
 */
router.get('/api/backup/status', (req, res) => {
  try {
    if (!backupRunning) {
      return res.json({
        running: false,
        message: 'Nenhum backup em andamento'
      });
    }

    let fileSize = 0;
    try {
      if (currentBackupFile && fs.existsSync(currentBackupFile)) {
        fileSize = fs.statSync(currentBackupFile).size;
      }
    } catch {
      // Silencia erros
    }

    const elapsed = Math.floor((Date.now() - (backupStartTime || Date.now())) / 1000);
    const mbps = fileSize > 0 ? (fileSize / 1024 / 1024 / Math.max(elapsed, 1)).toFixed(2) : '0.00';

    res.json({
      running: true,
      file: currentBackupFile,
      fileSize,
      mbps,
      elapsed
    });
  } catch (err) {
    res.json({ error: err.message, running: false });
  }
});

/**
 * POST /api/backup/cancel — Cancela backup
 */
router.post('/api/backup/cancel', (req, res) => {
  try {
    if (currentBackupPid) {
      try {
        execSync(`kill -9 ${currentBackupPid} 2>/dev/null || true`);
      } catch {
        // Silencia erros
      }
    }

    if (currentBackupFile && fs.existsSync(currentBackupFile)) {
      try {
        fs.unlinkSync(currentBackupFile);
      } catch {
        // Silencia erros
      }
    }

    backupRunning = false;
    currentBackupPid = null;
    currentBackupFile = null;

    res.json({ success: true, message: 'Backup cancelado' });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

/**
 * GET /api/backup/download — Download de backup
 */
router.get('/api/backup/download', (req, res) => {
  try {
    const { file } = req.query;
    if (!file) {
      return res.status(400).json({ error: 'file é obrigatório' });
    }

    // Path traversal guard
    const safePath = path.normalize(file).replace(/^(\.\/|\/\.)/, '/');
    const targetDir = path.dirname(safePath);
    const config = getBackupConfig();
    const baseDir = config.mount_point || '/mnt/synology_backup';

    if (!safePath.startsWith(baseDir)) {
      return res.status(403).json({ error: 'Acesso negado' });
    }

    res.download(safePath);
  } catch (err) {
    res.json({ error: err.message });
  }
});

/**
 * DELETE /api/backup/delete — Deleta backup
 */
router.delete('/api/backup/delete', (req, res) => {
  try {
    const { file } = req.body;
    if (!file) {
      return res.status(400).json({ error: 'file é obrigatório' });
    }

    const safePath = path.normalize(file).replace(/^(\.\/|\/\.)/, '/');
    const config = getBackupConfig();
    const baseDir = config.mount_point || '/mnt/synology_backup';

    if (!safePath.startsWith(baseDir)) {
      return res.status(403).json({ error: 'Acesso negado' });
    }

    if (fs.existsSync(safePath)) {
      fs.unlinkSync(safePath);
    }

    res.json({ success: true, message: 'Backup deletado' });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

/**
 * GET /api/backup/schedule — Lista agendamentos
 */
router.get('/api/backup/schedule', (req, res) => {
  try {
    const schedules = loadSchedules();
    res.json({ schedules });
  } catch (err) {
    res.json({ error: err.message, schedules: [] });
  }
});

/**
 * POST /api/backup/schedule — Cria/atualiza agendamento
 */
router.post('/api/backup/schedule', async (req, res) => {
  try {
    const { id, name, cronExpression, enabled = true } = req.body;

    if (!id || !name || !cronExpression) {
      return res.status(400).json({ error: 'id, name e cronExpression são obrigatórios' });
    }

    const schedules = loadSchedules();
    const existing = schedules.findIndex(s => s.id === id);

    if (existing >= 0) {
      schedules[existing] = { ...schedules[existing], name, cronExpression, enabled };
    } else {
      schedules.push({ id, name, cronExpression, enabled, lastRun: null });
    }

    saveSchedules(schedules);

    res.json({ success: true, message: 'Agendamento salvo' });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

/**
 * DELETE /api/backup/schedule/:id — Deleta agendamento
 */
router.delete('/api/backup/schedule/:id', async (req, res) => {
  try {
    const { id } = req.params;
    let schedules = loadSchedules();
    schedules = schedules.filter(s => s.id !== id);
    saveSchedules(schedules);
    res.json({ success: true, message: 'Agendamento removido' });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

/**
 * POST /api/backup/schedule/:id/toggle — Toggle enabled
 */
router.post('/api/backup/schedule/:id/toggle', async (req, res) => {
  try {
    const { id } = req.params;
    let schedules = loadSchedules();
    const sched = schedules.find(s => s.id === id);

    if (!sched) {
      return res.status(404).json({ error: 'Agendamento não encontrado' });
    }

    sched.enabled = !sched.enabled;
    saveSchedules(schedules);

    res.json({
      success: true,
      enabled: sched.enabled,
      message: `Agendamento ${sched.enabled ? 'ativado' : 'desativado'}`
    });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

// Inicia scheduler a cada 60 segundos
setInterval(() => {
  runScheduledBackup();
}, 60000);

module.exports = router;
