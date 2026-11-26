const express = require('express');
const si = require('systeminformation');
const router = express.Router();

/**
 * GET /api/status — Retorna métricas do sistema
 */
router.get('/api/status', async (req, res) => {
  try {
    const [osInfo, mem, fsSize, cpu, time] = await Promise.all([
      si.osInfo(),
      si.mem(),
      si.fsSize(),
      si.cpu(),
      si.time()
    ]);

    res.json({
      os: {
        hostname: osInfo.hostname,
        platform: osInfo.platform,
        distro: osInfo.distro,
        release: osInfo.release,
        kernel: osInfo.kernel,
        arch: osInfo.arch
      },
      cpu: {
        manufacturer: cpu.manufacturer,
        brand: cpu.brand,
        speed: cpu.speed,
        cores: cpu.cores,
        vendor: cpu.vendor
      },
      mem: {
        total: mem.total,
        available: mem.available,
        used: mem.used,
        free: mem.free,
        usedPercent: mem.active ? (mem.used / mem.total * 100).toFixed(2) : 0
      },
      disks: fsSize.map(disk => ({
        ...disk,
        use: (disk.used / disk.size * 100).toFixed(2),
        rw: disk.rw ? true : false
      })),
      time: {
        timezone: time.timezone,
        timezoneOffset: time.timezoneOffset
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/stream — Server-Sent Events para métricas em tempo real
 */
router.get('/api/stream', async (req, res) => {
  res.set('Content-Type', 'text/event-stream');
  res.set('Cache-Control', 'no-cache');
  res.set('Connection', 'keep-alive');

  const sendStatus = async () => {
    try {
      const [osInfo, mem, fsSize, cpu, time] = await Promise.all([
        si.osInfo(),
        si.mem(),
        si.fsSize(),
        si.cpu(),
        si.time()
      ]);

      const data = JSON.stringify({
        os: osInfo,
        cpu: cpu,
        mem: mem,
        disks: fsSize,
        time: time
      });

      res.write(`data: ${data}\n\n`);
    } catch (err) {
      res.write(`error: ${err.message}\n\n`);
    }
  };

  res.on('close', () => {
    clearInterval(interval);
  });

  const interval = setInterval(sendStatus, 2000);
  sendStatus();
});

module.exports = {
  register(app) {
    app.use('/api/status', router);
    if (!app.plugins) app.plugins = new (require('./plugin-manager')).default(app);
    app.plugins.registerPlugin({
      name: 'status',
      version: '1.0.0',
      description: 'Métricas do sistema em tempo real',
      routes: [
        'GET /api/status/status',
        'GET /api/status/stream'
      ]
    });
  },
  router
};
