const express = require('express');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { requireRoot } = require('./privileges');
const router = express.Router();

const run = promisify(execFile);

// Nome de pacote de qualquer gerenciador: sem `/` (bloqueia traversal) e sem
// começar com `-` (impede que o nome vire uma opção do comando).
const PACKAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9+._:@-]*$/;

// Remover estes pacotes quebra o boot, o login ou o próprio gerenciador de
// pacotes. Cobre systemd, glibc/libc, sudo/doas e o kernel de cada distro.
const PROTECTED_PACKAGES = new Set([
  'systemd', 'systemd-sysv', 'libsystemd0',
  'glibc', 'glibc-common', 'libc6', 'libc-bin', 'musl',
  'sudo', 'doas',
  'snapd', 'core',
  'grub', 'grub2', 'shim',
  'linux', 'linux-lts', 'linux-zen', 'linux-hardened', 'linux-rt',
  'linux-edge', 'linux-virt',
  'kernel', 'kernel-core', 'kernel-default', 'kernel-modules'
]);

const PROTECTED_PREFIXES = [
  'systemd-', 'libsystemd', 'libc6', 'glibc-', 'musl-', 'sudo-',
  'grub-', 'grub2-', 'shim-',
  'linux-image', 'linux-generic', 'linux-headers', 'linux-modules',
  'linux-firmware', 'kernel-'
];

function isProtected(name) {
  const normalized = String(name || '').trim().toLowerCase();
  if (!normalized) return false;
  return PROTECTED_PACKAGES.has(normalized)
    || PROTECTED_PREFIXES.some(prefix => normalized.startsWith(prefix));
}

function hasCommand(name) {
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  return dirs.some(dir => {
    try {
      fs.accessSync(path.join(dir, name), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

function makeApp(manager, name, version, publisher, notes = '') {
  return { name, version, revision: '', publisher, notes, manager, protected: isProtected(name) };
}

/**
 * `snap list` — Name Version Rev Tracking Publisher Notes
 */
function parseSnapList(output) {
  const lines = String(output || '').split('\n').map(line => line.trim()).filter(Boolean);
  const rows = lines[0] && /^Name\s/i.test(lines[0]) ? lines.slice(1) : lines;

  return rows
    .map(line => {
      const parts = line.split(/\s+/);
      if (parts.length < 2) return null;
      return {
        name: parts[0],
        version: parts[1],
        revision: parts[2] || '',
        publisher: (parts[4] || '').replace(/^\[|\]$/g, ''),
        notes: parts.slice(5).join(' '),
        manager: 'snap',
        protected: isProtected(parts[0])
      };
    })
    .filter(Boolean);
}

/**
 * `dpkg-query -W -f=...` — nome, versão e status abreviado (`ii` = instalado).
 */
function parseDpkgList(output) {
  return String(output || '')
    .split('\n')
    .map(line => line.split('\t'))
    .filter(parts => parts.length >= 3 && parts[2].trim().startsWith('i'))
    .map(([name, version]) => makeApp('dpkg', name.trim(), version.trim(), 'dpkg/apt'))
    .filter(app => app.name);
}

/**
 * `rpm -qa --qf=...` — nome, versão-release e fornecedor (vazio ou `(none)`).
 */
function parseRpmList(output) {
  return String(output || '')
    .split('\n')
    .map(line => line.split('\t'))
    .filter(parts => parts.length >= 2 && parts[0].trim())
    .map(([name, version, vendor]) => {
      const cleaned = (vendor || '').trim();
      const publisher = cleaned && cleaned !== '(none)' ? cleaned : 'rpm';
      return makeApp('rpm', name.trim(), version.trim(), publisher);
    });
}

/**
 * `pacman -Q` — "nome versão" separados por espaço.
 */
function parsePacmanList(output) {
  return String(output || '')
    .split('\n')
    .map(line => line.trim().split(/\s+/))
    .filter(parts => parts.length >= 2 && parts[0] && parts[1])
    .map(([name, version]) => makeApp('pacman', name, version, 'pacman'));
}

/**
 * `apk info -v` — "nome-versão"; o nome pode conter hífens (ex.: linux-lts),
 * então o corte é no primeiro hífen seguido de dígito.
 */
function parseApkList(output) {
  return String(output || '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const match = line.match(/^(.+?)-(\d\S*)$/);
      return match ? makeApp('apk', match[1], match[2], 'apk') : null;
    })
    .filter(Boolean);
}

// Cada distro lista e remove pacotes com um comando próprio. O painel detecta
// quem está instalado (dpkg, rpm, pacman, apk ou snap) em vez de exigir snap.
const MANAGERS = [
  {
    id: 'snap',
    title: 'snap',
    listBinary: 'snap',
    listArgs: ['list'],
    parse: parseSnapList,
    remove: async name => ({ command: 'snap', args: ['remove', name] })
  },
  {
    id: 'dpkg',
    title: 'dpkg/apt',
    listBinary: 'dpkg-query',
    listArgs: ['-W', '-f=${binary:Package}\t${Version}\t${db:Status-Abbrev}\n'],
    parse: parseDpkgList,
    remove: async name => (hasCommand('apt-get')
      ? {
        command: 'apt-get',
        args: ['remove', '-y', name],
        env: { DEBIAN_FRONTEND: 'noninteractive', LC_ALL: 'C' }
      }
      : { command: 'dpkg', args: ['--remove', name] })
  },
  {
    id: 'rpm',
    title: 'rpm',
    listBinary: 'rpm',
    listArgs: ['-qa', '--qf', '%{NAME}\t%{VERSION}-%{RELEASE}\t%{VENDOR}\n'],
    parse: parseRpmList,
    remove: async name => {
      if (hasCommand('dnf')) {
        return { command: 'dnf', args: ['remove', '-y', name], env: { LC_ALL: 'C' } };
      }
      if (hasCommand('zypper')) {
        return { command: 'zypper', args: ['--non-interactive', 'remove', '-y', name], env: { LC_ALL: 'C' } };
      }
      return { command: 'rpm', args: ['-e', name] };
    }
  },
  {
    id: 'pacman',
    title: 'pacman',
    listBinary: 'pacman',
    listArgs: ['-Q'],
    parse: parsePacmanList,
    remove: async name => ({ command: 'pacman', args: ['-Rns', '--noconfirm', name] })
  },
  {
    id: 'apk',
    title: 'apk',
    listBinary: 'apk',
    listArgs: ['info', '-v'],
    parse: parseApkList,
    remove: async name => ({ command: 'apk', args: ['del', name] })
  }
];

// Função pura (verificador injetado) para testar a detecção sem depender do host.
function pickManager(has = hasCommand) {
  return MANAGERS.find(manager => has(manager.listBinary)) || null;
}

function detectManagers(has = hasCommand) {
  return MANAGERS.filter(manager => has(manager.listBinary));
}

/**
 * GET /api/apps — Lista pacotes instalados pela distro detectada.
 * Snap, dpkg (Debian/Ubuntu), rpm (Fedora/RHEL/openSUSE), pacman e apk.
 */
router.get('/', async (req, res) => {
  const detected = detectManagers();
  if (!detected.length) {
    return res.json({ success: true, available: false, managers: [], apps: [] });
  }

  const apps = [];
  const failures = [];

  for (const manager of detected) {
    try {
      const { stdout } = await run(manager.listBinary, manager.listArgs, {
        timeout: 30000,
        maxBuffer: 16 * 1024 * 1024
      });
      apps.push(...manager.parse(stdout));
    } catch (err) {
      // Comando e/ou daemon indisponível: ainda aproveita a saída parcial.
      if (err.stdout) apps.push(...manager.parse(err.stdout));
      const detail = (err.stderr || err.message || '').trim();
      if (detail) failures.push(`${manager.title}: ${detail}`);
    }
  }

  apps.sort((a, b) => a.name.localeCompare(b.name));

  const payload = { success: true, available: true, managers: detected.map(manager => manager.id), apps };
  // Gerenciador presente mas sem resposta (ex.: daemon do snap parado):
  // explica em vez de exibir "nenhum pacote" quando a lista veio vazia.
  if (!apps.length && failures.length) payload.error = failures.join(' | ');
  res.json(payload);
});

/**
 * POST /api/apps/remove — Remove um pacote com o gerenciador da distro.
 * Body: { name, manager } — manager é o id devolvido por GET /api/apps.
 */
router.post('/remove', async (req, res) => {
  const name = req.body && req.body.name;
  const managerId = req.body && req.body.manager;

  if (!name) {
    return res.status(400).json({ success: false, error: 'Nome do pacote é obrigatório' });
  }
  if (!PACKAGE_NAME.test(name)) {
    return res.status(400).json({ success: false, error: 'Nome de pacote inválido' });
  }
  if (isProtected(name)) {
    return res.status(400).json({
      success: false,
      error: 'Pacote essencial (systemd, glibc, sudo ou kernel) não pode ser removido pelo painel'
    });
  }

  const detected = detectManagers();
  const manager = managerId
    ? detected.find(item => item.id === managerId)
    : (detected.length === 1 ? detected[0] : null);

  if (!manager) {
    return res.status(400).json({
      success: false,
      error: managerId
        ? 'Gerenciador de pacotes desconhecido ou indisponível neste sistema'
        : 'Informe o gerenciador do pacote (manager)'
    });
  }

  // Valida o nome primeiro (400) e só então exige root (403).
  if (requireRoot(res)) return;

  try {
    const { command, args, env } = await manager.remove(name);
    await run(command, args, {
      timeout: 300000,
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, ...(env || {}) }
    });
    res.json({ success: true, message: `Pacote ${name} removido (${manager.title}).` });
  } catch (err) {
    const detail = (err.stderr || err.message || '').trim();
    res.status(500).json({ success: false, error: detail || `Não foi possível remover ${name}` });
  }
});

module.exports = {
  register(app) {
    app.use('/api/apps', router);
  },
  router,
  _internals: {
    managers: MANAGERS,
    pickManager,
    detectManagers,
    isProtected,
    parseSnapList,
    parseDpkgList,
    parseRpmList,
    parsePacmanList,
    parseApkList
  }
};
