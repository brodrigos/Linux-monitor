const express = require('express');
const { execSync, exec } = require('child_process');
const router = express.Router();

/**
 * GET /api/remote-access/status — Status de serviços remotos
 */
router.get('/api/remote-access/status', (req, res) => {
  try {
    const status = {
      ssh: { running: true, port: 22 }, // Sempre rodando
      xrdp: { running: false },
      vnc: { running: false },
      novnc: { running: false }
    };

    // XRDP
    try {
      const xrdpStatus = execSync('systemctl is-active xrdp 2>/dev/null || echo inactive', { encoding: 'utf-8' }).trim();
      status.xrdp.running = xrdpStatus === 'active';
    } catch {
      status.xrdp.error = 'N/A';
    }

    // VNC
    try {
      execSync('pidof x11vnc', { stdio: 'ignore' });
      status.vnc.running = true;
    } catch {
      status.vnc.running = false;
    }

    // noVNC (websockify)
    try {
      execSync('pidof websockify', { stdio: 'ignore' });
      status.novnc.running = true;
    } catch {
      status.novnc.running = false;
    }

    res.json(status);
  } catch (err) {
    res.json({ error: err.message });
  }
});

/**
 * POST /api/remote-access/xrdp — Controla XRDP
 */
router.post('/api/remote-access/xrdp', (req, res) => {
  try {
    const { action } = req.body;

    if (!action || !['start', 'stop', 'restart'].includes(action)) {
      return res.status(400).json({ error: 'action deve ser start, stop ou restart' });
    }

    execSync(`systemctl ${action} xrdp`);

    res.json({
      success: true,
      message: `XRDP ${action}dido`
    });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

/**
 * POST /api/remote-access/vnc — Controla VNC
 */
router.post('/api/remote-access/vnc', (req, res) => {
  try {
    const { action } = req.body;

    if (!action || !['start', 'stop', 'restart'].includes(action)) {
      return res.status(400).json({ error: 'action deve ser start, stop ou restart' });
    }

    if (action === 'start') {
      // Inicia x11vnc em background
      exec('nohup x11vnc -forever -nopw -rfbport 5900 >/dev/null 2>&1 &', (err) => {
        if (err) res.json({ error: err.message, success: false });
        else res.json({ success: true, message: 'VNC iniciado' });
      });
    } else if (action === 'stop') {
      execSync('pkill x11vnc 2>/dev/null || true', { stdio: 'ignore' });
      res.json({ success: true, message: 'VNC parado' });
    } else if (action === 'restart') {
      execSync('pkill x11vnc 2>/dev/null || true', { stdio: 'ignore' });
      exec('nohup x11vnc -forever -nopw -rfbport 5900 >/dev/null 2>&1 &', (err) => {
        if (err) res.json({ error: err.message, success: false });
        else res.json({ success: true, message: 'VNC reiniciado' });
      });
    }
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

/**
 * POST /api/remote-access/novnc — Controla noVNC (websockify)
 */
router.post('/api/remote-access/novnc', (req, res) => {
  try {
    const { action } = req.body;

    if (!action || !['start', 'stop', 'restart'].includes(action)) {
      return res.status(400).json({ error: 'action deve ser start, stop ou restart' });
    }

    if (action === 'start') {
      // Inicia websockify em background
      exec('nohup websockify 6080 localhost:5900 >/dev/null 2>&1 &', (err) => {
        if (err) res.json({ error: err.message, success: false });
        else res.json({ success: true, message: 'noVNC iniciado' });
      });
    } else if (action === 'stop') {
      execSync('pkill websockify 2>/dev/null || true', { stdio: 'ignore' });
      res.json({ success: true, message: 'noVNC parado' });
    } else if (action === 'restart') {
      execSync('pkill websockify 2>/dev/null || true', { stdio: 'ignore' });
      exec('nohup websockify 6080 localhost:5900 >/dev/null 2>&1 &', (err) => {
        if (err) res.json({ error: err.message, success: false });
        else res.json({ success: true, message: 'noVNC reiniciado' });
      });
    }
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

module.exports = router;
