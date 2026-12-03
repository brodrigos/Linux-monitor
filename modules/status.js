const express = require('express');
const fs = require('fs');
const si = require('systeminformation');
const { isRoot } = require('./privileges');
const router = express.Router();

// Ícones disponíveis em public/distros/. O servidor escolhe a chave a partir
// de /etc/os-release, então o frontend só precisa montar distros/<chave>.svg.
const DISTRO_ICONS = new Set([
  'ubuntu', 'debian', 'fedora', 'opensuse', 'archlinux', 'alpinelinux', 'centos',
  'redhat', 'rockylinux', 'almalinux', 'linuxmint', 'manjaro', 'kalilinux',
  'raspberrypi', 'gentoo', 'nixos', 'voidlinux', 'slackware', 'zorin',
  'elementary', 'popos', 'deepin', 'endeavouros', 'solus', 'linux'
]);

// IDs de /etc/os-release (e derivados) que usam o ícone da distro base.
const DISTRO_ALIASES = {
  arch: 'archlinux',
  endeavouros: 'endeavouros',
  garuda: 'archlinux',
  artix: 'archlinux',
  cachyos: 'archlinux',
  arcolinux: 'archlinux',
  rhel: 'redhat',
  ol: 'redhat',
  amzn: 'redhat',
  'centos-stream': 'centos',
  'opensuse-leap': 'opensuse',
  'opensuse-tumbleweed': 'opensuse',
  suse: 'opensuse',
  sles: 'opensuse',
  alpine: 'alpinelinux',
  void: 'voidlinux',
  kali: 'kalilinux',
  parrot: 'debian',
  devuan: 'debian',
  mx: 'debian',
  raspbian: 'raspberrypi',
  pop: 'popos',
  'elementary-os': 'elementary',
  'linux-mint': 'linuxmint',
  nobara: 'fedora',
  bazzite: 'fedora',
  ultramarine: 'fedora'
};

let osReleaseCache = null;

function readOsRelease() {
  if (osReleaseCache) return osReleaseCache;

  const info = { id: '', like: [], name: '' };
  try {
    const raw = fs.readFileSync('/etc/os-release', 'utf-8');
    for (const line of raw.split('\n')) {
      const match = line.match(/^([A-Z_]+)=(.*)$/);
      if (!match) continue;
      const value = match[2].trim().replace(/^"(.*)"$/, '$1');
      if (match[1] === 'ID') info.id = value.toLowerCase();
      else if (match[1] === 'ID_LIKE') info.like = value.toLowerCase().split(/\s+/).filter(Boolean);
      else if (match[1] === 'NAME' && !info.name) info.name = value;
    }
  } catch {
    // Sem /etc/os-release: cai no ícone genérico do Linux
  }

  osReleaseCache = info;
  return info;
}

/**
 * Escolhe o ícone da distro a partir de um /etc/os-release já lido: ID exato,
 * alias de derivados, ID_LIKE e, por último, o nome da distro (ex.: "openSUSE
 * Leap"). Função pura para ser testável. Fallback: linux (Tux).
 */
function resolveDistroIcon(release, distroName) {
  const info = release || {};
  const like = Array.isArray(info.like) ? info.like : [];
  const candidates = [String(info.id || '').toLowerCase(), ...like].filter(Boolean);

  for (const candidate of candidates) {
    const alias = DISTRO_ALIASES[candidate];
    if (alias) return alias;
    if (DISTRO_ICONS.has(candidate)) return candidate;
  }

  const haystack = `${info.id || ''} ${like.join(' ')} ${info.name || ''} ${distroName || ''}`.toLowerCase();
  for (const icon of DISTRO_ICONS) {
    if (icon !== 'linux' && haystack.includes(icon)) return icon;
  }

  return 'linux';
}

function distroIcon(distroName) {
  return resolveDistroIcon(readOsRelease(), distroName);
}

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
      distroId: readOsRelease().id || '',
      distroIcon: distroIcon(osInfo.distro),
      release: osInfo.release,
      kernel: osInfo.kernel,
      arch: osInfo.arch,
      uptime,
      root: isRoot()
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
  collectStatus,
  distroIcon,
  resolveDistroIcon,
  distroIcons: Array.from(DISTRO_ICONS)
};
