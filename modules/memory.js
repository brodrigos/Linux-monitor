const express = require('express');
const { execSync } = require('child_process');
const si = require('systeminformation');
const router = express.Router();

/**
 * POST /api/memory/clear-cache — Limpa cache do kernel
 */
router.post('/api/memory/clear-cache', async (req, res) => {
  try {
    execSync('sync');
    execSync('echo 3 | sudo tee /proc/sys/vm/drop_caches');
    res.json({ success: true, message: 'Cache liberado com sucesso' });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

module.exports = router;
