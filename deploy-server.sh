#!/bin/bash
set -e

SERVER="192.168.1.101"
REMOTE_DIR="/home/linux-monitor/Linux-monitor"
DEPLOY_DIR="${HOME}/linux-monitor-deploy-$(date +%s)"

# Criar dir temporário no servidor
ssh ${SERVER} "mkdir -p ${DEPLOY_DIR}"

# Copiar arquivos
ssh ${SERVER} "cat > ${DEPLOY_DIR}/server.js << 'HEREDOC_EOF'
const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');

const app = express();
const server = http.createServer(app);

// Configuração base
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Registra módulos
app.use(require('./modules/status'));
app.use(require('./modules/system'));
app.use(require('./modules/memory'));
app.use(require('./modules/disk'));
app.use(require('./modules/apps'));
app.use(require('./modules/backup'));
app.use(require('./modules/remote-access'));

// WebSocket SSH
require('./ws-ssh')(server);

// Inicia servidor
server.listen(3032, () => {
  console.log('Linux-monitor running on port 3032');
});
HEREDOC_EOF"

ssh ${SERVER} "cat > ${DEPLOY_DIR}/ws-ssh.js << 'HEREDOC_EOF'
const express = require('express');
const WebSocket = require('ws');
const { spawn } = require('child_process');
const { initSSHWebSocket } = require('./ws-ssh');

// WebSocket SSH via node-pty /ws/ssh
const wss = new WebSocket.Server({ server, path: '/ws/ssh' });

wss.on('connection', (ws, req) => {
  const params = new URL(req.url, 'http://localhost').searchParams;
  const host = params.get('host');
  const port = parseInt(params.get('port') || 22);
  const username = params.get('username');
  const password = params.get('password');
  const cols = parseInt(params.get('cols') || 80);
  const rows = parseInt(params.get('rows') || 24);

  if (!host || !username || !password) {
    ws.send('Erro: host, username e password são obrigatórios');
    ws.close();
    return;
  }

  // SSH via sshpass
  const ssh = spawn('sshpass', [
    '-p', password,
    '-f',
    '-o', 'StrictHostKeyChecking=no',
    'ssh',
    '-p', String(port),
    username + '@' + host,
    '-t', '-t',
    '-o', 'RequestTTY=yes'
  ]);

  ws.on('message', (msg) => {
    const data = Buffer.from(msg.toString());
    ssh.stdin.write(data);
  });

  ssh.stdout.on('data', (data) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(data.toString());
    }
  });

  ssh.stderr.on('data', (data) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send('stderr: ' + data.toString());
    }
  });

  ssh.on('close', (code) => {
    ws.close();
  });

  ws.on('close', () => {
    ssh.kill();
  });

  ws.on('error', (err) => {
    ssh.kill();
  });

  // Resize terminal
  ws.on('resize', (data) => {
    ssh.resize(data.cols, data.rows);
  });
});

module.exports = { initSSHWebSocket: () => {} };
HEREDOC_EOF"

ssh ${SERVER} "cat > ${DEPLOY_DIR}/ecosystem.config.js << 'HEREDOC_EOF'
module.exports = {
  apps: [{
    name: 'linux-monitor',
    script: 'server.js',
    cwd: '/home/linux-monitor/Linux-monitor',
    instances: 1,
    exec_mode: 'fork',
    max_memory_restart: '1G',
    env: {
      NODE_ENV: 'production',
      PORT: 3032
    },
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
    error_file: '/home/linux-monitor/logs/linux-monitor/error.log',
    out_file: '/home/linux-monitor/logs/linux-monitor/out.log',
    pid_file: '/home/linux-monitor/logs/linux-monitor/linux-monitor.pid'
  }]
};
HEREDOC_EOF"

ssh ${SERVER} "cat > ${DEPLOY_DIR}/modules/status.js << 'HEREDOC_EOF'
const express = require('express');
const si = require('systeminformation');
const { execSync } = require('child_process');
const router = express.Router();

/**
 * Obtém métricas do sistema
 */
async function getSystemMetrics() {
  const [cpu, cpuLoad, cpuTemp, mem, fsSize, osInfo, time] = await Promise.all([
    si.cpu(),
    si.cpuLoad(),
    si.cpuTemperature(),
    si.mem(),
    si.fsSize(),
    si.osInfo(),
    si.time()
  ]);

  // Processa disks
  const disks = fsSize.map(disk => ({
    ...disk,
    usedPercent: disk.used / disk.size * 100
  }));

  return {
    cpu: {
      manufacturer: cpu.manufacturer,
      brand: cpu.brand,
      speed: cpu.speed,
      cores: cpu.cores,
      vendor: cpu.vendor
    },
    cpuLoad: {
      load: cpuLoad.loadavg,
      total: cpuLoad.total,
      idle: cpuLoad.idle,
      user: cpuLoad.user,
      system: cpuLoad.system
    },
    cpuTemp: {
      temperatures: cpuTemp.sensors || [],
      main: cpuTemp.main || null
    },
    mem: {
      total: mem.total,
      available: mem.available,
      used: mem.used,
      free: mem.free,
      shared: mem.shared,
      buffers: mem.buffers,
      cached: mem.cached,
      usedPercent: mem.used / mem.total * 100
    },
    disks,
    os: {
      hostname: osInfo.hostname,
      platform: osInfo.platform,
      distro: osInfo.distro,
      release: osInfo.release,
      kernel: osInfo.kernel,
      arch: osInfo.arch,
      type: osInfo.type
    },
    time: {
      currentTime: time.currentTime,
      timezone: time.timezone,
      timezoneOffset: time.tzOffset
    }
  };
}

/**
 * GET /api/status — Retorna métricas do sistema
 */
router.get('/api/status', async (req, res) => {
  try {
    const metrics = await getSystemMetrics();
    res.json(metrics);
  } catch (err) {
    res.json({ error: err.message });
  }
});

/**
 * GET /api/stream — SSE com métricas a cada 2s
 */
router.get('/api/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  res.write('keepalive\n');

  const interval = setInterval(async () => {
    try {
      const metrics = await getSystemMetrics();
      res.write('data: ' + JSON.stringify(metrics) + '\n\n');
    } catch (err) {
      res.write('error: ' + err.message + '\n\n');
    }
  }, 2000);

  req.on('close', () => {
    clearInterval(interval);
  });
});

module.exports = router;
HEREDOC_EOF"

ssh ${SERVER} "cat > ${DEPLOY_DIR}/modules/system.js << 'HEREDOC_EOF'
const express = require('express');
const { execSync } = require('child_process');
const si = require('systeminformation');
const router = express.Router();

/**
 * GET /api/services — Lista serviços systemd
 */
router.get('/api/services', (req, res) => {
  try {
    const services = [];

    // Usa systemctl list-units para listar todos
    let output;
    try {
      output = execSync('systemctl list-units --type=service --all --no-pager --no-legend 2>/dev/null || echo ""', { encoding: 'utf-8' });
    } catch {
      output = '';
    }

    const lines = output.trim().split('\n').filter(Boolean);
    const serviceDetails = {};

    lines.forEach(line => {
      const parts = line.split(/\s+/);
      if (parts.length >= 3) {
        const name = parts[0];
        const state = parts[3];
        serviceDetails[name] = { name, state: state || 'unknown' };
      }
    });

    // Usa systemctl show para obter detalhes
    Object.keys(serviceDetails).forEach(name => {
      try {
        const showOutput = execSync('systemctl show ' + name + ' --property=ExecStart,ActiveState,SubState,LoadState,Description 2>/dev/null || echo ""', { encoding: 'utf-8' });
        const details = serviceDetails[name];
        const lines2 = showOutput.trim().split('\n');

        lines2.forEach(line => {
          const parts = line.split('=');
          if (parts.length === 2) {
            details[parts[0]] = parts[1];
          }
        });
      } catch {
        // Silencia erros
      }
    });

    res.json({ services: Object.values(serviceDetails) });
  } catch (err) {
    res.json({ error: err.message, services: [] });
  }
});

/**
 * POST /api/service/action — Inicia, para ou reinicia serviço
 */
router.post('/api/service/action', (req, res) => {
  try {
    const { action, service } = req.body;

    if (!action || !service) {
      return res.status(400).json({ error: 'action e service são obrigatórios' });
    }

    const validActions = ['start', 'stop', 'restart'];
    if (!validActions.includes(action)) {
      return res.status(400).json({ error: 'action deve ser start, stop ou restart' });
    }

    execSync('systemctl ' + action + ' ' + service, { stdio: 'ignore' });

    res.json({
      success: true,
      message: 'Serviço ' + service + ' ' + action + 'dido'
    });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

/**
 * GET /api/processes — Lista processos com CPU e memória
 */
router.get('/api/processes', async (req, res) => {
  try {
    const processes = await si.processes();
    res.json(processes.sort((a, b) => b.cpu - a.cpu));
  } catch (err) {
    res.json({ error: err.message, processes: [] });
  }
});

/**
 * POST /api/process/action — Mata processo
 */
router.post('/api/process/action', (req, res) => {
  try {
    const { pid, signal = 15 } = req.body;

    if (!pid) {
      return res.status(400).json({ error: 'pid é obrigatório' });
    }

    // Tenta sinal normal, depois kill -9
    try {
      execSync('kill -' + signal + ' ' + pid, { stdio: 'ignore' });
    } catch {
      try {
        execSync('kill -9 ' + pid, { stdio: 'ignore' });
      } catch {
        return res.json({ error: 'Não foi possível matar o PID ' + pid, success: false });
      }
    }

    res.json({
      success: true,
      message: 'Processo ' + pid + ' finalizado'
    });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

module.exports = router;
HEREDOC_EOF"

ssh ${SERVER} "cat > ${DEPLOY_DIR}/modules/memory.js << 'HEREDOC_EOF'
const express = require('express');
const { execSync } = require('child_process');
const router = express.Router();

/**
 * POST /api/memory/clear-cache — Dropa caches do kernel
 */
router.post('/api/memory/clear-cache', (req, res) => {
  try {
    execSync('sync && echo 3 > /proc/sys/vm/drop_caches');
    res.json({
      success: true,
      message: 'Cache do kernel liberado com sucesso'
    });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

module.exports = router;
HEREDOC_EOF"

ssh ${SERVER} "cat > ${DEPLOY_DIR}/modules/disk.js << 'HEREDOC_EOF'
const express = require('express');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const router = express.Router();

/**
 * GET /api/dir-scan — Escaneia diretório com tamanhos
 */
router.get('/api/dir-scan', (req, res) => {
  try {
    const { path: scanPath = '/' } = req.query;

    // Segurança: não permitir sair do root
    const safePath = path.normalize(scanPath).replace(/^(\.\/|\/\.)/, '/');
    if (!safePath || safePath !== '/' && !safePath.startsWith('/')) {
      return res.status(400).json({ error: 'Path inválido' });
    }

    // Executa du -sk para tamanhos
    let output;
    try {
      output = execSync('du -sk "' + safePath + '" 2>/dev/null || true', { encoding: 'utf-8' });
    } catch (err) {
      return res.json({ error: err.message, items: [], path: scanPath });
    }

    const items = [];
    const lines = output.trim().split('\n').filter(Boolean);

    // Se for diretório, escaneia conteúdo
    try {
      const stats = fs.statSync(safePath);
      if (stats.isDirectory()) {
        const dirContents = execSync('ls -la "' + safePath + '" 2>/dev/null || true', { encoding: 'utf-8' });
        const entries = dirContents.trim().split('\n').filter(Boolean).slice(1); // Remove 'total'

        entries.forEach(entry => {
          const parts = entry.split(/\s+/);
          const perms = parts[0];
          const name = parts[7] || '';
          const isLink = perms.startsWith('l');
          const linkTarget = isLink ? parts.slice(9).join(' ') : '';

          items.push({
            name: name,
            isDirectory: perms.startsWith('d'),
            isLink: isLink,
            linkTarget: linkTarget,
            permissions: perms
          });
        });
      } else {
        const stats = fs.statSync(safePath);
        items.push({
          name: path.basename(safePath),
          size: stats.size,
          isDirectory: false,
          modified: new Date(stats.mtimeMs).toISOString()
        });
      }
    } catch (err) {
      items.push({ name: 'Erro ao ler', error: err.message });
    }

    res.json({
      path: scanPath,
      items: items
    });
  } catch (err) {
    res.json({ error: err.message, items: [], path: '/' });
  }
});

/**
 * GET /api/disk-suggestions — Sugestões de limpeza
 */
router.get('/api/disk-suggestions', (req, res) => {
  try {
    const suggestions = {};

    try {
      const journalOutput = execSync('journalctl --disk-usage 2>/dev/null || echo 0B', { encoding: 'utf-8' });
      suggestions.journal = {
        size: journalOutput.trim(),
        canClean: true,
        description: 'Logs do systemd-journald'
      };
    } catch {
      suggestions.journal = { size: 'N/A', canClean: false };
    }

    try {
      const aptOutput = execSync('du -sb /var/cache/apt 2>/dev/null || echo 0', { encoding: 'utf-8' });
      const aptSize = parseInt(aptOutput.split('\t')[0], 10) || 0;
      suggestions.apt = {
        size: aptSize,
        canClean: true,
        description: 'Cache do APT (pacotes baixados)'
      };
    } catch {
      suggestions.apt = { size: 0, canClean: false };
    }

    try {
      const tmpOutput = execSync('du -sb /tmp 2>/dev/null || echo 0', { encoding: 'utf-8' });
      const tmpSize = parseInt(tmpOutput.split('\t')[0], 10) || 0;
      suggestions.tmp = {
        size: tmpSize,
        canClean: true,
        description: 'Diretório /tmp'
      };
    } catch {
      suggestions.tmp = { size: 0, canClean: false };
    }

    try {
      const snapOutput = execSync('snap list --disabled 2>/dev/null || echo ""', { encoding: 'utf-8' });
      const snapCount = snapOutput.trim().split('\n').filter(Boolean).length;
      suggestions.snaps = {
        count: snapCount,
        canClean: snapCount > 0,
        description: 'Pacotes Snap desabilitados'
      };
    } catch {
      suggestions.snaps = { count: 0, canClean: false };
    }

    res.json(suggestions);
  } catch (err) {
    res.json({ error: err.message });
  }
});

/**
 * POST /api/disk-cleanup — Executa limpeza
 */
router.post('/api/disk-cleanup', async (req, res) => {
  try {
    const { target } = req.body;

    let results = {};

    if (target === 'all' || target === 'journal') {
      try {
        execSync('journalctl --vacuum-size=100M 2>/dev/null || true');
        results.journal = 'Limpo (100MB max)';
      } catch (err) {
        results.journal = 'Erro: ' + err.message;
      }
    }

    if (target === 'all' || target === 'apt') {
      try {
        execSync('apt-get clean 2>/dev/null || true');
        results.apt = 'Limpo';
      } catch (err) {
        results.apt = 'Erro: ' + err.message;
      }
    }

    if (target === 'all' || target === 'tmp') {
      try {
        execSync('rm -rf /tmp/* 2>/dev/null || true');
        results.tmp = 'Limpo';
      } catch (err) {
        results.tmp = 'Erro: ' + err.message;
      }
    }

    if (target === 'all' || target === 'snaps') {
      try {
        const snaps = execSync('snap list --disabled 2>/dev/null || echo ""', { encoding: 'utf-8' });
        const snapNames = snaps.trim().split('\n')
          .filter(Boolean)
          .slice(1)
          .map(line => line.split(/\s+/)[1]);

        for (const snap of snapNames) {
          try {
            execSync('snap remove ' + snap + ' 2>/dev/null || true');
          } catch (err) {
            // Silencia erros de snap
          }
        }
        results.snaps = snapNames.length + ' removidos';
      } catch (err) {
        results.snaps = 'Erro: ' + err.message;
      }
    }

    res.json({
      success: true,
      results: results,
      message: 'Limpeza concluída: ' + (target === 'all' ? 'todos os alvos' : target)
    });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

module.exports = router;
HEREDOC_EOF"

ssh ${SERVER} "cat > ${DEPLOY_DIR}/modules/apps.js << 'HEREDOC_EOF'
const express = require('express');
const { execSync } = require('child_process');
const router = express.Router();

const criticalPkgs = ['systemd', 'snapd', 'bash', 'core', 'libc6', 'linux-base', 'ubuntu-keyring', 'linux-monitor'];

/**
 * GET /api/apps — Lista apps instalados (snap + apt)
 */
router.get('/api/apps', (req, res) => {
  try {
    const apps = {
      snap: [],
      manual: []
    };

    // Snap packages
    try {
      const snapOutput = execSync('snap list 2>/dev/null || echo ""', { encoding: 'utf-8' });
      const snapLines = snapOutput.trim().split('\n').filter(Boolean).slice(1);
      apps.snap = snapLines.map(line => {
        const parts = line.split(/\s+/);
        return {
          name: parts[0],
          version: parts[1],
          developer: parts[3],
          description: parts[4]
        };
      });
    } catch {
      // Silencia erros
    }

    // Manual packages
    try {
      const aptOutput = execSync('dpkg-query -W -f=\'${Package}\\n\' 2>/dev/null || echo ""', { encoding: 'utf-8' });
      const manualPackages = aptOutput.trim().split('\n').filter(Boolean);
      apps.manual = manualPackages.map(pkg => ({
        name: pkg,
        version: execSync('dpkg-query -W -f=\'${Version}\' ' + pkg + ' 2>/dev/null || echo unknown', { encoding: 'utf-8' }).trim()
      }));
    } catch {
      // Silencia erros
    }

    res.json(apps);
  } catch (err) {
    res.json({ error: err.message, apps: { snap: [], manual: [] } });
  }
});

/**
 * POST /api/app/remove — Remove aplicativo
 */
router.post('/api/app/remove', (req, res) => {
  try {
    const { name, type } = req.body;

    if (!name || !type) {
      return res.status(400).json({ error: 'name e type são obrigatórios' });
    }

    // Verifica critical packages
    if (criticalPkgs.includes(name)) {
      return res.json({ error: 'Package crítico: ' + name, success: false });
    }

    let result;
    if (type === 'snap') {
      result = execSync('snap remove ' + name + ' 2>/dev/null', { encoding: 'utf-8' });
    } else {
      result = execSync('apt-get remove -y ' + name + ' 2>/dev/null', { encoding: 'utf-8' });
    }

    res.json({
      success: true,
      message: 'App ' + name + ' removido'
    });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

module.exports = router;
HEREDOC_EOF"

ssh ${SERVER} "cat > ${DEPLOY_DIR}/modules/backup.js << 'HEREDOC_EOF'
const express = require('express');
const { execSync, exec } = require('child_process');
const fs = require('fs');
const path = require('path');
const router = express.Router();

const SCHEDULE_PATH = path.join(__dirname, '..', 'backup-schedule.json');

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
    // Silencia erros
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
function shouldRunSchedule(cronExpr, now) {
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
  const release = execSync('cat /etc/os-release 2>/dev/null | grep "^VERSION_ID=" | cut -d= -f2 | tr -d "\\\\"', { encoding: 'utf-8' }).trim() || 'unknown';
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeHostname = hostname.replace(/[^\w]/g, '_');
  const fileName = safeHostname + '_' + distro + '_' + release + '_' + timestamp + '.tar.gz';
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

    const lastRun = sched.lastRun ? new Date(sched.lastRun) : null;
    if (lastRun && (now - lastRun) < 60000) return;

    try {
      const config = getBackupConfig();
      const targetDir = config.mount_point || config.nas_ip ? '/mnt/' + config.nas_ip + '/backups' : '/tmp/backups';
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

      const command = 'tar czf ' + fullPath + ' ' + exclusions + ' -- / 2>/dev/null';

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
      const lsOutput = execSync('ls -la "' + dir + '" 2>/dev/null || echo ""', { encoding: 'utf-8' });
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
              name: name,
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

    res.json({ directory: dir, files: files });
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
            size: size,
            used: used,
            available: available,
            usePercent: usePercent
          });
        }
      });
    } catch {
      // Silencia erros
    }

    const config = getBackupConfig();
    destinations.push({
      type: 'nas',
      name: 'NAS',
      ip: config.nas_ip,
      mountPoint: config.mount_point,
      connected: true
    });

    const localDir = '/tmp/linux-monitor-backups';
    ensureNasMounted(localDir);
    destinations.push({
      type: 'local',
      name: 'Local',
      path: localDir,
      size: 'N/A'
    });

    res.json({ destinations: destinations });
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

    const command = 'tar czf ' + fullPath + ' ' + exclusions + ' -- / 2>/dev/null';

    const proc = exec(command, (err, stdout, stderr) => {
      backupRunning = false;
      currentBackupPid = null;
      currentBackupFile = null;
    });

    currentBackupPid = proc.pid;

    res.json({
      success: true,
      fileName: fileName,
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
      fileSize: fileSize,
      mbps: mbps,
      elapsed: elapsed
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
        execSync('kill -9 ' + currentBackupPid + ' 2>/dev/null || true');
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

    const safePath = path.normalize(file).replace(/^(\.\/|\/\.)/, '/');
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
    res.json({ schedules: schedules });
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
      message: 'Agendamento ' + (sched.enabled ? 'ativado' : 'desativado')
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
HEREDOC_EOF"

ssh ${SERVER} "cat > ${DEPLOY_DIR}/modules/remote-access.js << 'HEREDOC_EOF'
const express = require('express');
const { execSync, exec } = require('child_process');
const router = express.Router();

/**
 * GET /api/remote-access/status — Status de serviços remotos
 */
router.get('/api/remote-access/status', (req, res) => {
  try {
    const status = {
      ssh: { running: true, port: 22 },
      xrdp: { running: false },
      vnc: { running: false },
      novnc: { running: false }
    };

    try {
      const xrdpStatus = execSync('systemctl is-active xrdp 2>/dev/null || echo inactive', { encoding: 'utf-8' }).trim();
      status.xrdp.running = xrdpStatus === 'active';
    } catch {
      status.xrdp.error = 'N/A';
    }

    try {
      execSync('pidof x11vnc', { stdio: 'ignore' });
      status.vnc.running = true;
    } catch {
      status.vnc.running = false;
    }

    try {
      execSync('pidof websockify', { stdio: 'ignore' });
      status.novnc.running = true;
    } catch {
      status.novnc.running = false;
    }

    res.json(status);
  } catch (err) {
    res.json({ error: err.message });
  }
});

/**
 * POST /api/remote-access/xrdp — Controla XRDP
 */
router.post('/api/remote-access/xrdp', (req, res) => {
  try {
    const { action } = req.body;

    if (!action || !['start', 'stop', 'restart'].includes(action)) {
      return res.status(400).json({ error: 'action deve ser start, stop ou restart' });
    }

    execSync('systemctl ' + action + ' xrdp');

    res.json({
      success: true,
      message: 'XRDP ' + action + 'dido'
    });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

/**
 * POST /api/remote-access/vnc — Controla VNC
 */
router.post('/api/remote-access/vnc', (req, res) => {
  try {
    const { action } = req.body;

    if (!action || !['start', 'stop', 'restart'].includes(action)) {
      return res.status(400).json({ error: 'action deve ser start, stop ou restart' });
    }

    if (action === 'start') {
      exec('nohup x11vnc -forever -nopw -rfbport 5900 >/dev/null 2>&1 &', (err) => {
        if (err) res.json({ error: err.message, success: false });
        else res.json({ success: true, message: 'VNC iniciado' });
      });
    } else if (action === 'stop') {
      execSync('pkill x11vnc 2>/dev/null || true', { stdio: 'ignore' });
      res.json({ success: true, message: 'VNC parado' });
    } else if (action === 'restart') {
      execSync('pkill x11vnc 2>/dev/null || true', { stdio: 'ignore' });
      exec('nohup x11vnc -forever -nopw -rfbport 5900 >/dev/null 2>&1 &', (err) => {
        if (err) res.json({ error: err.message, success: false });
        else res.json({ success: true, message: 'VNC reiniciado' });
      });
    }
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

/**
 * POST /api/remote-access/novnc — Controla noVNC (websockify)
 */
router.post('/api/remote-access/novnc', (req, res) => {
  try {
    const { action } = req.body;

    if (!action || !['start', 'stop', 'restart'].includes(action)) {
      return res.status(400).json({ error: 'action deve ser start, stop ou restart' });
    }

    if (action === 'start') {
      exec('nohup websockify 6080 localhost:5900 >/dev/null 2>&1 &', (err) => {
        if (err) res.json({ error: err.message, success: false });
        else res.json({ success: true, message: 'noVNC iniciado' });
      });
    } else if (action === 'stop') {
      execSync('pkill websockify 2>/dev/null || true', { stdio: 'ignore' });
      res.json({ success: true, message: 'noVNC parado' });
    } else if (action === 'restart') {
      execSync('pkill websockify 2>/dev/null || true', { stdio: 'ignore' });
      exec('nohup websockify 6080 localhost:5900 >/dev/null 2>&1 &', (err) => {
        if (err) res.json({ error: err.message, success: false });
        else res.json({ success: true, message: 'noVNC reiniciado' });
      });
    }
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

module.exports = router;
HEREDOC_EOF"

# Deploy
ssh ${SERVER} "
  cd ${REMOTE_DIR}
  mkdir -p modules
  
  # Backup antigo (se existir)
  if [ -f server.js ]; then
    mkdir -p backup-\$(date +%Y%m%d%H%M%S)
    cp server.js backup-\$(date +%Y%m%d%H%M%S)/
    [ -d modules ] && cp -r modules backup-\$(date +%Y%m%d%H%M%S)/
  fi
  
  # Deploy
  cp ${DEPLOY_DIR}/server.js .
  cp ${DEPLOY_DIR}/ws-ssh.js .
  cp ${DEPLOY_DIR}/ecosystem.config.js .
  
  mkdir -p modules
  for f in modules/*.js; do
    cp ${DEPLOY_DIR}/\${f#.\//} modules/\${f#.\//}
  done
  
  # Reiniciar
  pm2 restart linux-monitor || pm2 start ecosystem.config.js
  
  echo '✅ Deploy concluído com sucesso!'
"

# Limpar
rm -rf ${DEPLOY_DIR}
