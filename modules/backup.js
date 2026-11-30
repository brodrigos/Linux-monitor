const express = require('express');
const { exec, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const util = require('util');
const router = express.Router();

const execAsync = util.promisify(exec);
const BACKUP_DIR = '/var/backups/linux-monitor';
const SCHEDULE_FILE = path.join(__dirname, '..', 'backup-schedule.json');

// Lock para evitar backups simultâneos
let backupRunning = false;
let activeBackup = null; // { pid, file, startTime, name }

/**
 * Garante que o diretório de backup existe
 */
async function ensureBackupDir() {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

/**
 * Obtém hostname e info do sistema para nome do backup
 */
function getBackupName() {
  const hostname = (() => {
    try {
      return require('child_process').execSync('hostname', { encoding: 'utf-8' }).trim();
    } catch {
      return 'linux-monitor';
    }
  })();
  
  const distro = (() => {
    try {
      const osRelease = fs.readFileSync('/etc/os-release', 'utf-8');
      const match = osRelease.match(/^PRETTY_NAME="(.+?)"$/m);
      return match ? match[1].split(' ')[0] : 'unknown';
    } catch {
      return 'unknown';
    }
  })();
  
  const version = (() => {
    try {
      const osRelease = fs.readFileSync('/etc/os-release', 'utf-8');
      const match = osRelease.match(/^VERSION_ID="(.+?)"$/m);
      return match ? match[1] : 'unknown';
    } catch {
      return 'unknown';
    }
  })();
  
  return { hostname, distro, version };
}

/**
 * GET /api/backup/list — Lista backups existentes
 */
router.get('/list', async (req, res) => {
  try {
    await ensureBackupDir();
    const backups = [];
    const files = fs.readdirSync(BACKUP_DIR);
    
    for (const file of files) {
      if (file.endsWith('.tar.gz')) {
        const stats = fs.statSync(path.join(BACKUP_DIR, file));
        backups.push({
          name: file,
          size: stats.size,
          sizeFormatted: formatSize(stats.size),
          created: new Date(stats.mtimeMs).toISOString()
        });
      }
    }

    res.json({
      success: true,
      backups,
      total: backups.length
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/backup/destinations — Lista destinos disponíveis
 */
router.get('/destinations', async (req, res) => {
  try {
    const destinations = [];
    
    // Diretório de backup padrão
    destinations.push({
      id: 'default',
      path: BACKUP_DIR,
      label: 'Backup Local (/var/backups/linux-monitor)',
      available: true
    });
    
    // Verificar mounts NAS
    const nasPaths = ['/mnt/synology_backup', '/mnt/nas-test'];
    for (const nasPath of nasPaths) {
      try {
        const stats = fs.statSync(nasPath);
        if (stats.isDirectory()) {
          // Verificar se é montável (espaço disponível)
          const df = await execAsync(`df "${nasPath}" 2>/dev/null`).catch(() => ({ stdout: '' }));
          const available = df.stdout && !df.stdout.includes('100%');
          
          destinations.push({
            id: nasPath.replace(/\//g, '_'),
            path: nasPath,
            label: `NAS (${nasPath})`,
            available
          });
        }
      } catch {
        destinations.push({
          id: nasPath.replace(/\//g, '_'),
          path: nasPath,
          label: `NAS (${nasPath}) - Não montado`,
          available: false
        });
      }
    }
    
    res.json({
      success: true,
      destinations
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/backup/status — Status geral do backup (sem parâmetro)
 */
router.get('/status', async (req, res) => {
  try {
    if (backupRunning && activeBackup) {
      const elapsed = Math.floor((Date.now() - activeBackup.startTime) / 1000);
      const fileSize = (() => {
        try {
          return fs.statSync(activeBackup.file).size;
        } catch {
          return 0;
        }
      })();
      
      const rate = elapsed > 0 ? (fileSize / elapsed) : 0;
      const totalSize = (() => {
        // Estimativa do tamanho total (etc + home)
        try {
          const etcSize = parseInt(execSyncSafe('du -sb /etc 2>/dev/null'), 10) || 0;
          const homeSize = parseInt(execSyncSafe('du -sb /home 2>/dev/null'), 10) || 0;
          return etcSize + homeSize;
        } catch {
          return 0;
        }
      })();
      
      const progress = totalSize > 0 ? Math.min((fileSize / totalSize) * 100, 99) : 0;
      
      res.json({
        success: true,
        running: true,
        activeBackup: {
          name: activeBackup.name,
          file: activeBackup.file,
          size: fileSize,
          sizeFormatted: formatSize(fileSize),
          progress: Math.round(progress),
          rate: formatSize(rate) + '/s',
          elapsed: formatDuration(elapsed),
          totalSize
        }
      });
    } else {
      // Verificar se há algum tar rodando
      try {
        const { stdout } = await execAsync('pgrep -f "tar czf" 2>/dev/null || true');
        const hasTar = stdout.trim().length > 0;
        
        res.json({
          success: true,
          running: hasTar,
          activeBackup: null
        });
      } catch {
        res.json({
          success: true,
          running: false,
          activeBackup: null
        });
      }
    }
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/backup/status/:name — Status de backup específico
 */
router.get('/status/:name', async (req, res) => {
  try {
    const filePath = path.join(BACKUP_DIR, req.params.name);
    const stats = fs.statSync(filePath);
    res.json({
      success: true,
      exists: true,
      size: stats.size,
      sizeFormatted: formatSize(stats.size),
      created: new Date(stats.mtimeMs).toISOString()
    });
  } catch {
    res.json({ success: true, exists: false });
  }
});

/**
 * POST /api/backup/start — Inicia backup
 */
router.post('/start', async (req, res) => {
  try {
    if (backupRunning) {
      return res.status(409).json({
        success: false,
        error: 'Um backup já está em execução'
      });
    }

    const { destination = BACKUP_DIR } = req.body;
    await ensureBackupDir();

    const { hostname, distro, version } = getBackupName();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupFile = `${BACKUP_DIR}/linux-monitor-${hostname}-${distro}-${version}-${timestamp}.tar.gz`;

    // Monta comando tar
    let cmd = `tar czf ${backupFile} `;
    const paths = ['/etc', '/home'];
    const validPaths = [];
    for (const p of paths) {
      if (fs.existsSync(p)) {
        validPaths.push(p);
      }
    }
    
    if (validPaths.length === 0) {
      return res.status(500).json({
        success: false,
        error: 'Nenhum caminho válido para backup (/etc e /home não existem)'
      });
    }
    
    cmd += validPaths.join(' ');

    // Iniciar backup em background
    const tarProcess = spawn('sh', ['-c', cmd], {
      stdio: ['ignore', 'ignore', 'pipe']
    });

    activeBackup = {
      pid: tarProcess.pid,
      file: backupFile,
      startTime: Date.now(),
      name: path.basename(backupFile)
    };
    backupRunning = true;

    // Monitorar processo
    tarProcess.on('close', (code) => {
      backupRunning = false;
      activeBackup = null;
      if (code === 0) {
        console.log(`[backup] Backup concluído: ${backupFile}`);
      } else {
        console.error(`[backup] Backup falhou com código ${code}: ${backupFile}`);
        // Remover arquivo parcial
        try {
          fs.unlinkSync(backupFile);
        } catch {
          // Ignorar
        }
      }
    });

    tarProcess.on('error', (err) => {
      backupRunning = false;
      activeBackup = null;
      console.error(`[backup] Erro ao iniciar backup: ${err.message}`);
    });

    res.json({
      success: true,
      message: `Backup iniciado: ${timestamp}`,
      file: backupFile,
      name: path.basename(backupFile)
    });
  } catch (err) {
    backupRunning = false;
    activeBackup = null;
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/backup/cancel — Cancela backup em execução
 */
router.post('/cancel', async (req, res) => {
  try {
    if (!backupRunning || !activeBackup) {
      return res.json({
        success: true,
        message: 'Nenhum backup em execução'
      });
    }

    // Tentar kill pelo PID
    try {
      await execAsync(`kill ${activeBackup.pid}`);
    } catch {
      // Processo já pode ter terminado
    }

    // Também matar processos tar
    try {
      const { stdout } = await execAsync('pgrep -f "tar czf" 2>/dev/null || true');
      const pids = stdout.trim().split('\n').filter(Boolean);
      for (const pid of pids) {
        try {
          await execAsync(`kill ${pid}`);
        } catch {
          // Silencia
        }
      }
    } catch {
      // Silencia
    }

    // Remover arquivo parcial
    if (activeBackup.file && fs.existsSync(activeBackup.file)) {
      try {
        fs.unlinkSync(activeBackup.file);
      } catch {
        // Ignorar
      }
    }

    backupRunning = false;
    activeBackup = null;

    res.json({ success: true, message: 'Backup cancelado e arquivo parcial removido' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/backup/download/:name — Baixa backup
 */
router.get('/download/:name', async (req, res) => {
  try {
    const filePath = path.join(BACKUP_DIR, req.params.name);
    
    // Segurança: prevenir path traversal
    const safePath = path.normalize(filePath);
    if (!safePath.startsWith(BACKUP_DIR)) {
      return res.status(400).json({ error: 'Path inválido' });
    }
    
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Backup não encontrado' });
    }
    
    res.download(filePath, req.params.name);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * DELETE /api/backup/delete — Remove backup (query param: file)
 */
router.delete('/delete', async (req, res) => {
  try {
    const fileName = req.query.file;
    if (!fileName) {
      return res.status(400).json({ error: 'Parâmetro "file" é obrigatório' });
    }

    const filePath = path.join(BACKUP_DIR, fileName);
    
    // Segurança: prevenir path traversal
    const safePath = path.normalize(filePath);
    if (!safePath.startsWith(BACKUP_DIR)) {
      return res.status(400).json({ error: 'Path inválido' });
    }
    
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Backup não encontrado' });
    }

    fs.unlinkSync(filePath);
    res.json({ success: true, message: 'Backup removido' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/backup/schedule — Lista agendamentos
 */
router.get('/schedule', async (req, res) => {
  try {
    const schedules = loadSchedules();
    res.json({
      success: true,
      schedules,
      total: schedules.length
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/backup/schedule — Cria agendamento
 */
router.post('/schedule', async (req, res) => {
  try {
    const { name, cronExpression, enabled = true } = req.body;
    
    if (!name || !cronExpression) {
      return res.status(400).json({
        success: false,
        error: 'Nome e expressão cron são obrigatórios'
      });
    }

    const schedules = loadSchedules();
    const id = Date.now().toString();
    
    const schedule = {
      id,
      name,
      cronExpression,
      enabled,
      createdAt: new Date().toISOString(),
      lastRun: null
    };

    schedules.push(schedule);
    saveSchedules(schedules);

    res.json({
      success: true,
      schedule,
      message: `Agendamento "${name}" criado`
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/backup/schedule/:id/toggle — Ativar/pausar agendamento
 */
router.post('/schedule/:id/toggle', async (req, res) => {
  try {
    const schedules = loadSchedules();
    const schedule = schedules.find(s => s.id === req.params.id);
    
    if (!schedule) {
      return res.status(404).json({ success: false, error: 'Agendamento não encontrado' });
    }

    schedule.enabled = !schedule.enabled;
    saveSchedules(schedules);

    res.json({
      success: true,
      schedule: {
        id: schedule.id,
        name: schedule.name,
        cronExpression: schedule.cronExpression,
        enabled: schedule.enabled
      },
      message: schedule.enabled ? 'Agendamento ativado' : 'Agendamento pausado'
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * DELETE /api/backup/schedule/:id — Remove agendamento
 */
router.delete('/schedule/:id', async (req, res) => {
  try {
    const schedules = loadSchedules();
    const index = schedules.findIndex(s => s.id === req.params.id);
    
    if (index === -1) {
      return res.status(404).json({ success: false, error: 'Agendamento não encontrado' });
    }

    const removed = schedules.splice(index, 1)[0];
    saveSchedules(schedules);

    res.json({
      success: true,
      message: `Agendamento "${removed.name}" removido`
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * Helpers para agendamentos
 */
function loadSchedules() {
  try {
    if (!fs.existsSync(SCHEDULE_FILE)) {
      fs.writeFileSync(SCHEDULE_FILE, '[]', 'utf-8');
      return [];
    }
    const data = fs.readFileSync(SCHEDULE_FILE, 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

function saveSchedules(schedules) {
  fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(schedules, null, 2), 'utf-8');
}

function formatSize(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function formatDuration(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function execSyncSafe(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf-8', timeout: 5000 }).trim();
  } catch {
    return '0';
  }
}

module.exports = {
  register(app) {
    app.use('/api/backup', router);
    if (!app.plugins) app.plugins = new (require('./plugin-manager')).default(app);
    app.plugins.registerPlugin({
      name: 'backup',
      version: '1.0.0',
      description: 'Gerenciamento de backups',
      routes: [
        'GET /api/backup/list',
        'GET /api/backup/destinations',
        'GET /api/backup/status',
        'GET /api/backup/status/:name',
        'POST /api/backup/start',
        'POST /api/backup/cancel',
        'GET /api/backup/download/:name',
        'DELETE /api/backup/delete',
        'GET /api/backup/schedule',
        'POST /api/backup/schedule',
        'POST /api/backup/schedule/:id/toggle',
        'DELETE /api/backup/schedule/:id'
      ]
    });
  },
  router
};
