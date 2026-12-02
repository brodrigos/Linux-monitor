const express = require('express');
const si = require('systeminformation');
const router = express.Router();

function round(value, digits = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Number(number.toFixed(digits));
}

/**
 * Coleta um snapshot único usado tanto por /api/status quanto pelo SSE.
 * O frontend depende exatamente destes nomes de campo.
 */
async function collectStatus() {
  const [osInfo, mem, fsSize, cpu, load, temperature, time] = await Promise.all([
    si.osInfo(),
    si.mem(),
    si.fsSize(),
    si.cpu(),
    si.currentLoad(),
    si.cpuTemperature().catch(() => ({ main: null })),
    si.time()
  ]);

  const usagePercent = mem.total ? round((mem.used / mem.total) * 100) : 0;
  const loadPerCore = Array.isArray(load.cpus)
    ? load.cpus.map(core => round(core.load))
    : [];
  const mainTemp = Number(temperature.main);
  const uptime = Number.isFinite(time.uptime) ? time.uptime : 0;

  return {
    os: {
      hostname: osInfo.hostname,
      platform: osInfo.platform,
      distro: osInfo.distro,
      release: osInfo.release,
      kernel: osInfo.kernel,
      arch: osInfo.arch,
      uptime
    },
    cpu: {
      manufacturer: cpu.manufacturer,
      brand: cpu.brand,
      speed: cpu.speed,
      cores: cpu.cores,
      physicalCores: cpu.physicalCores,
      load: round(load.currentLoad),
      loadPerCore,
      temperature: mainTemp > 0 ? round(mainTemp) : null
    },
    mem: {
      total: mem.total,
      used: mem.used,
      available: mem.available,
      free: mem.free,
      usagePercent,
      swapused: mem.swapused || 0,
      swaptotal: mem.swaptotal || 0
    },
    disks: fsSize.map(disk => ({
      fs: disk.fs,
      type: disk.type,
      size: disk.size,
      used: disk.used,
      available: disk.available,
      use: round(disk.use != null ? disk.use : (disk.used / disk.size) * 100),
      mount: disk.mount
    })),
    time: {
      timezone: time.timezone,
      timezoneOffset: time.timezoneOffset
    }
  };
}

/**
 * GET /api/status — Retorna métricas do sistema
 */
router.get('/', async (req, res) => {
  try {
    res.json(await collectStatus());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/status/stream — Server-Sent Events para métricas em tempo real
 */
router.get('/stream', async (req, res) => {
  res.set('Content-Type', 'text/event-stream');
  res.set('Cache-Control', 'no-cache, no-transform');
  res.set('Connection', 'keep-alive');
  res.set('X-Accel-Buffering', 'no');
  res.flushHeaders();

  let closed = false;

  const sendStatus = async () => {
    if (closed) return;
    try {
      const payload = await collectStatus();
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch (err) {
      res.write(`event: error\ndata: ${JSON.stringify({ error: err.message })}\n\n`);
    }
  };

  const interval = setInterval(sendStatus, 2000);

  res.on('close', () => {
    closed = true;
    clearInterval(interval);
  });

  sendStatus();
});

module.exports = {
  register(app) {
    app.use('/api/status', router);
  },
  router,
  collectStatus
};
