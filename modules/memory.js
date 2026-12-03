const express = require('express');
const fs = require('fs');
const si = require('systeminformation');
const { requireRoot } = require('./privileges');
const router = express.Router();

function memoryPayload(mem) {
  return {
    total: mem.total,
    used: mem.used,
    available: mem.available,
    free: mem.free,
    usagePercent: mem.total ? Number(((mem.used / mem.total) * 100).toFixed(1)) : 0,
    swapused: mem.swapused || 0,
    swaptotal: mem.swaptotal || 0
  };
}

/**
 * GET /api/memory — Retorna informações de memória
 */
router.get('/', async (req, res) => {
  try {
    res.json({ success: true, mem: memoryPayload(await si.mem()) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/memory/clear-cache — Limpa cache do kernel (requer root)
 */
router.post('/clear-cache', async (req, res) => {
  if (requireRoot(res)) return;

  try {
    fs.writeFileSync('/proc/sys/vm/drop_caches', '3');
    const mem = memoryPayload(await si.mem());
    res.json({ success: true, message: 'Cache do kernel liberado.', mem });
  } catch (err) {
    const error = err.code === 'EACCES' || err.code === 'EPERM'
      ? 'Permissão negada: o painel precisa rodar como root para limpar o cache.'
      : err.message;
    res.status(500).json({ success: false, error });
  }
});

module.exports = {
  register(app) {
    app.use('/api/memory', router);
  },
  router
};
