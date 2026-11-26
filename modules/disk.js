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
      output = execSync(`du -sk "${safePath}" 2>/dev/null || true`, { encoding: 'utf-8' });
    } catch (err) {
      return res.json({ error: err.message, items: [], path: scanPath });
    }

    const items = [];
    const lines = output.trim().split('\n').filter(Boolean);

    // Se for diretório, escaneia conteúdo
    try {
      const stats = fs.statSync(safePath);
      if (stats.isDirectory()) {
        const dirContents = execSync(`ls -la "${safePath}" 2>/dev/null || true`, { encoding: 'utf-8' });
        const entries = dirContents.trim().split('\n').filter(Boolean).slice(1); // Remove 'total'

        entries.forEach(entry => {
          const parts = entry.split(/\s+/);
          const perms = parts[0];
          const name = parts[7] || '';
          const isLink = perms.startsWith('l');
          const linkTarget = isLink ? parts.slice(9).join(' ') : '';

          items.push({
            name,
            isDirectory: perms.startsWith('d'),
            isLink,
            linkTarget,
            permissions: perms
          });
        });
      } else {
        // É arquivo
        const stats = fs.statSync(safePath);
        items.push({
          name: path.basename(safePath),
          size: stats.size,
          isDirectory: false,
          modified: new Date(stats.mtimeMs).toISOString()
        });
      }
    } catch (err) {
      // Erro ao ler diretório
      items.push({ name: 'Erro ao ler', error: err.message });
    }

    res.json({
      path: scanPath,
      items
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
      // Journal size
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
      // APT cache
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
      // Temp directory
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

    // Snap packages (desabilitados)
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
        results.journal = `Erro: ${err.message}`;
      }
    }

    if (target === 'all' || target === 'apt') {
      try {
        execSync('apt-get clean 2>/dev/null || true');
        results.apt = 'Limpo';
      } catch (err) {
        results.apt = `Erro: ${err.message}`;
      }
    }

    if (target === 'all' || target === 'tmp') {
      try {
        execSync('rm -rf /tmp/* 2>/dev/null || true');
        results.tmp = 'Limpo';
      } catch (err) {
        results.tmp = `Erro: ${err.message}`;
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
            execSync(`snap remove ${snap} 2>/dev/null || true`);
          } catch (err) {
            // Silencia erros de snap
          }
        }
        results.snaps = `${snapNames.length} removidos`;
      } catch (err) {
        results.snaps = `Erro: ${err.message}`;
      }
    }

    res.json({
      success: true,
      results,
      message: `Limpeza concluída: ${target === 'all' ? 'todos os alvos' : target}`
    });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

module.exports = {
  register(app) {
    app.use('/api/disk', router);
    if (!app.plugins) app.plugins = new (require('./plugin-manager')).default(app);
    app.plugins.registerPlugin({
      name: 'disk',
      version: '1.0.0',
      description: 'Gerenciamento de disco e limpeza',
      routes: [
        'GET /api/disk/dir-scan',
        'GET /api/disk/disk-suggestions',
        'POST /api/disk/disk-cleanup'
      ]
    });
  },
  router
};
