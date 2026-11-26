const express = require('express');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const router = express.Router();

const BACKUP_DIR = '/var/backups/linux-monitor';

/**
 * GET /api/backup/list — Lista backups existentes
 */
router.get('/api/backup/list', (req, res) => {
  try {
    const backups = [];
    try {
      const files = fs.readdirSync(BACKUP_DIR);
      for (const file of files) {
        if (file.endsWith('.tar.gz')) {
          const stats = fs.statSync(path.join(BACKUP_DIR, file));
          backups.push({
            name: file,
            size: stats.size,
            created: new Date(stats.mtimeMs).toISOString()
          });
        }
      }
    } catch {
      // Backup dir doesn't exist yet
    }

    res.json({
      backups,
      total: backups.length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/backup/start — Inicia backup
 */
router.post('/api/backup/start', (req, res) => {
  try {
    const { exclude = [] } = req.body;

    // Cria diretório se não existir
    if (!fs.existsSync(BACKUP_DIR)) {
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupFile = `${BACKUP_DIR}/linux-monitor-${timestamp}.tar.gz`;

    // Monta comando
    let cmd = `tar czf ${backupFile} `;
    const paths = ['/etc', '/home'];
    paths.forEach((p, i) => {
      if (i > 0) cmd += ' ';
      if (!fs.existsSync(p)) return;
      cmd += `${p} `;
    });

    execSync(cmd, { stdio: 'ignore' });

    res.json({
      success: true,
      message: `Backup iniciado: ${timestamp}`,
      file: backupFile
    });
  } catch (err) {
    res.status(500).json({ error: err.message, success: false });
  }
});

/**
 * GET /api/backup/status/:name — Status de backup específico
 */
router.get('/api/backup/status/:name', (req, res) => {
  try {
    const filePath = path.join(BACKUP_DIR, req.params.name);
    const stats = fs.statSync(filePath);
    res.json({
      exists: true,
      size: stats.size,
      created: new Date(stats.mtimeMs).toISOString()
    });
  } catch {
    res.json({ exists: false });
  }
});

/**
 * POST /api/backup/cancel — Cancela backup (se em execução)
 */
router.post('/api/backup/cancel', (req, res) => {
  try {
    // Verifica se há tar em execução
    const pids = execSync('pgrep -f "tar czf"', { encoding: 'utf-8' }).trim();
    if (pids) {
      pids.split('\n').forEach(pid => {
        try {
          execSync(`kill -15 ${pid}`, { stdio: 'ignore' });
        } catch {
          // Silencia
        }
      });
    }
    res.json({ success: true, message: 'Backup cancelado' });
  } catch (err) {
    res.json({ success: true, message: 'Nenhum backup em execução' });
  }
});

/**
 * GET /api/backup/download/:name — Baixa backup
 */
router.get('/api/backup/download/:name', (req, res) => {
  try {
    const filePath = path.join(BACKUP_DIR, req.params.name);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Backup não encontrado' });
    }
    res.download(filePath, req.params.name);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * DELETE /api/backup/delete/:name — Remove backup
 */
router.delete('/api/backup/delete/:name', (req, res) => {
  try {
    const filePath = path.join(BACKUP_DIR, req.params.name);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Backup não encontrado' });
    }
    fs.unlinkSync(filePath);
    res.json({ success: true, message: 'Backup removido' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/backup/schedule — Lista agendamentos
 */
router.get('/api/backup/schedule', (req, res) => {
  try {
    // Usa crontab para listar
    const cronOutput = execSync('crontab -l 2>/dev/null || echo ""', { encoding: 'utf-8' });
    const backups = cronOutput.split('\n')
      .filter(line => line.includes('linux-monitor') && line.includes('tar'))
      .map(line => {
        const parts = line.split('\t')[1] || '';
        return { schedule: parts, command: line };
      });

    res.json({
      backups,
      total: backups.length
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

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
        'POST /api/backup/start',
        'GET /api/backup/status/:name',
        'POST /api/backup/cancel',
        'GET /api/backup/download/:name',
        'DELETE /api/backup/delete/:name',
        'GET /api/backup/schedule'
      ]
    });
  },
  router
};
