const express = require('express');
const { execSync } = require('child_process');
const router = express.Router();

const criticalPkgs = [
  'systemd', 'snapd', 'bash', 'core', 'libc6',
  'linux-base', 'ubuntu-keyring', 'linux-monitor',
  'linux-modules', 'linux-image', 'linux-headers',
  'udev', 'dbus', 'systemd-sysv', 'init',
  'shim', 'grub', 'plymouth'
];

/**
 * GET /api/apps — Lista apps instalados (snap + apt)
 */
router.get('/api/apps', (req, res) => {
  try {
    const apps = { snap: [], apt: [] };

    // Snap packages
    try {
      const snapOutput = execSync('snap list 2>/dev/null || echo ""', { encoding: 'utf-8' });
      const lines = snapOutput.trim().split('\n').filter(Boolean).slice(1);
      lines.forEach(line => {
        const parts = line.split(/\s+/);
        if (parts.length >= 3) {
          apps.snap.push({
            name: parts[0],
            version: parts[1],
            revision: parts[parts.length - 1]
          });
        }
      });
    } catch {
      apps.snap = [];
    }

    // Apt packages (manual installs)
    try {
      const manualOutput = execSync('apt-mark showmanual 2>/dev/null || echo ""', { encoding: 'utf-8' });
      const manualPkgs = manualOutput.trim().split('\n').filter(Boolean);

      // Obtém info detalhada via dpkg-query
      apps.apt = manualPkgs.map(pkg => {
        try {
          const info = execSync(`dpkg-query -W -f '${'${'}Package-Depends${'};${'}${'}Version${'}\n' ${pkg} 2>/dev/null`, { encoding: 'utf-8' });
          const parts = info.trim().split(' ');
          return {
            name: pkg,
            version: parts[1] || 'unknown'
          };
        } catch {
          return { name: pkg, version: 'unknown' };
        }
      });
    } catch {
      apps.apt = [];
    }

    res.json(apps);
  } catch (err) {
    res.json({ error: err.message, snap: [], apt: [] });
  }
});

/**
 * POST /api/app/remove — Remove pacote (snap ou apt)
 */
router.post('/api/app/remove', async (req, res) => {
  try {
    const { name, type } = req.body;

    if (!name || !type) {
      return res.status(400).json({ error: 'name e type são obrigatórios' });
    }

    // Verifica se é pacote crítico
    if (criticalPkgs.some(pkg => name.includes(pkg))) {
      return res.json({
        error: `Pacote "${name}" é crítico e não pode ser removido`,
        success: false,
        critical: true
      });
    }

    if (type === 'snap') {
      try {
        execSync(`snap remove ${name} 2>/dev/null || true`);
        res.json({ success: true, message: `Snap "${name}" removido` });
      } catch (err) {
        res.json({ error: err.message, success: false });
      }
    } else if (type === 'apt') {
      try {
        execSync(`apt-get remove -y ${name} 2>/dev/null || true`);
        res.json({ success: true, message: `Apt "${name}" removido` });
      } catch (err) {
        res.json({ error: err.message, success: false });
      }
    } else {
      return res.status(400).json({ error: 'type deve ser snap ou apt' });
    }
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

module.exports = router;
