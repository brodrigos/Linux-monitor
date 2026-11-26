const express = require('express');
const { execSync } = require('child_process');
const si = require('systeminformation');
const router = express.Router();

/**
 * GET /api/memory — Retorna informações de memória
 */
router.get('/api/memory', async (req, res) => {
  try {
    const mem = await si.mem();
    res.json({
      total: mem.total,
      available: mem.available,
      used: mem.used,
      free: mem.free,
      usedPercent: mem.active ? (mem.used / mem.total * 100).toFixed(2) : 0
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /api/memory/clear-cache — Limpa cache do kernel
 */
router.post('/api/memory/clear-cache', async (req, res) => {
  try {
    execSync('sync');
    execSync('echo 3 | sudo tee /proc/sys/vm/drop_caches');
    res.json({ success: true, message: 'Cache liberado com sucesso' });
  } catch (err) {
    res.status(500).json({ error: err.message, success: false });
  }
});

module.exports = {
  register(app) {
    app.use('/api/memory', router);
    if (!app.plugins) app.plugins = new (require('./plugin-manager')).default(app);
    app.plugins.registerPlugin({
      name: 'memory',
      version: '1.0.0',
      description: 'Gerenciamento de memória',
      routes: [
        'GET /api/memory',
        'POST /api/memory/clear-cache'
      ]
    });
  },
  router
};
