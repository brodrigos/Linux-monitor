const express = require('express');
const { execSync } = require('child_process');
const si = require('systeminformation');
const router = express.Router();

/**
 * GET /api/apps — Lista aplicações instaladas (snap)
 */
router.get('/api/apps', (req, res) => {
  try {
    const apps = execSync('snap list 2>/dev/null || echo ""', { encoding: 'utf-8' });
    const lines = apps.trim().split('\n').filter(Boolean).slice(1); // Remove header

    const appsList = lines.map(line => {
      const parts = line.split(/\s+/);
      return {
        name: parts[0],
        version: parts[1],
        publisher: parts[2] ? parts[2].replace('[', '') : '',
        description: parts.slice(3).join(' ')
      };
    });

    res.json(appsList);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/apps/remove — Remove snap package
 */
router.post('/api/apps/remove', (req, res) => {
  try {
    const { name } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Nome do package é obrigatório' });
    }

    execSync(`snap remove ${name} 2>/dev/null || true`);
    res.json({ success: true, message: `Package ${name} removido` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = {
  register(app) {
    app.use('/api/apps', router);
    if (!app.plugins) app.plugins = new (require('./plugin-manager')).default(app);
    app.plugins.registerPlugin({
      name: 'apps',
      version: '1.0.0',
      description: 'Gerenciamento de aplicações snap',
      routes: [
        'GET /api/apps',
        'POST /api/apps/remove'
      ]
    });
  },
  router
};
