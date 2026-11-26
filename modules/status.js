const express = require('express');
const si = require('systeminformation');
const { execSync } = require('child_process');
const router = express.Router();

/**
 * Obtém métricas do sistema
 */
async function getSystemMetrics() {
  const [cpu, mem, fsSize, osInfo, time] = await Promise.all([
    si.cpu(),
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
    cpuTemp: {
      temperatures: [],
      main: null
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
      res.write(`data: ${JSON.stringify(metrics)}\n\n`);
    } catch (err) {
      res.write(`error: ${err.message}\n\n`);
    }
  }, 2000);

  req.on('close', () => {
    clearInterval(interval);
  });
});

module.exports = router;
