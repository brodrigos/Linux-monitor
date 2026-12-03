const express = require('express');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { requireRoot } = require('./privileges');
const router = express.Router();

const exec = promisify(execFile);

const MAX_ITEMS = 300;
const MAX_CANDIDATES = 2000;
const BLOCKED_ROOTS = ['/proc', '/sys', '/dev'];

function isSafePath(target) {
  if (typeof target !== 'string' || !target.startsWith('/') || target.includes('\0')) return false;
  const normalized = path.normalize(target);
  return !BLOCKED_ROOTS.some(root => normalized === root || normalized.startsWith(`${root}/`));
}

/**
 * Converte a saída de `du -sb` em Map<caminho, bytes>.
 */
function parseDu(output) {
  const sizes = new Map();
  String(output || '').split('\n').forEach(line => {
    const [size, ...rest] = line.split('\t');
    const filePath = rest.join('\t');
    const bytes = Number.parseInt(size, 10);
    if (filePath && Number.isFinite(bytes)) sizes.set(filePath, bytes);
  });
  return sizes;
}

async function du(targets, timeout = 20000) {
  try {
    const { stdout } = await exec('du', ['-sb', '--', ...targets], {
      timeout,
      maxBuffer: 16 * 1024 * 1024
    });
    return parseDu(stdout);
  } catch (err) {
    // du sai com código != 0 quando algum item é ilegível, mas ainda lista os demais.
    return parseDu(err.stdout);
  }
}

async function duBytes(target) {
  const sizes = await du([target]);
  return sizes.get(target) ?? null;
}

async function countDisabledSnaps() {
  try {
    const { stdout } = await exec('snap', ['list', '--all'], { timeout: 8000 });
    return stdout.split('\n').filter(line => /\bdisabled\b/.test(line)).length;
  } catch {
    return 0;
  }
}

/**
 * GET /api/disk/scan?path=/ — Lista o conteúdo de um diretório com tamanhos.
 */
router.get('/scan', async (req, res) => {
  const requested = req.query.path || '/';

  if (!isSafePath(requested)) {
    return res.status(400).json({ success: false, error: 'Caminho inválido ou não permitido', items: [] });
  }

  const target = path.normalize(requested);

  let stats;
  try {
    stats = fs.statSync(target);
  } catch (err) {
    return res.status(404).json({ success: false, error: `Não foi possível abrir ${target}: ${err.code || err.message}`, items: [] });
  }

  if (!stats.isDirectory()) {
    return res.json({
      success: true,
      path: target,
      parent: path.dirname(target),
      total: 1,
      truncated: false,
      items: [{
        name: path.basename(target),
        path: target,
        isDir: false,
        isLink: false,
        sizeBytes: stats.size,
        modified: stats.mtime.toISOString()
      }]
    });
  }

  let entries;
  try {
    entries = fs.readdirSync(target, { withFileTypes: true });
  } catch (err) {
    return res.status(403).json({ success: false, error: `Sem permissão para ler ${target}`, items: [] });
  }

  // Mede até MAX_CANDIDATES itens para ordenar de verdade antes de cortar.
  const candidates = entries.slice(0, MAX_CANDIDATES);
  const fullPaths = candidates.map(entry => path.join(target, entry.name));
  const sizes = fullPaths.length ? await du(fullPaths, 25000) : new Map();

  const items = candidates.map((entry, index) => {
    const fullPath = fullPaths[index];
    let modified = null;
    try {
      modified = fs.lstatSync(fullPath).mtime.toISOString();
    } catch {
      // Item removido durante o scan
    }
    return {
      name: entry.name,
      path: fullPath,
      isDir: entry.isDirectory(),
      isLink: entry.isSymbolicLink(),
      sizeBytes: sizes.has(fullPath) ? sizes.get(fullPath) : null,
      modified
    };
  });

  items.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    if (a.sizeBytes == null && b.sizeBytes == null) return a.name.localeCompare(b.name);
    if (a.sizeBytes == null) return 1;
    if (b.sizeBytes == null) return -1;
    return b.sizeBytes - a.sizeBytes;
  });

  res.json({
    success: true,
    path: target,
    parent: path.dirname(target),
    total: entries.length,
    truncated: entries.length > MAX_ITEMS,
    items: items.slice(0, MAX_ITEMS)
  });
});

// Cada distro guarda o cache de pacotes em um lugar e limpa com um comando.
// O painel detecta o gerenciador disponível, então a limpeza funciona em
// Ubuntu/Debian, Fedora/RHEL, openSUSE, Arch e Alpine.
const PACKAGE_MANAGERS = [
  {
    id: 'apt',
    binary: 'apt-get',
    title: 'Cache do APT',
    description: 'Remove pacotes .deb já baixados. Nada instalado é afetado.',
    cachePath: '/var/cache/apt',
    args: ['clean']
  },
  {
    id: 'dnf',
    binary: 'dnf',
    title: 'Cache do DNF',
    description: 'Limpa metadados e pacotes baixados pelo DNF. Nada instalado é afetado.',
    cachePath: '/var/cache/dnf',
    args: ['clean', 'all']
  },
  {
    id: 'zypper',
    binary: 'zypper',
    title: 'Cache do Zypper',
    description: 'Limpa repositórios e pacotes baixados pelo Zypper. Nada instalado é afetado.',
    cachePath: '/var/cache/zypp',
    args: ['clean', '--all']
  },
  {
    id: 'pacman',
    binary: 'pacman',
    title: 'Cache do Pacman',
    description: 'Remove pacotes antigos de /var/cache/pacman/pkg. Nada instalado é afetado.',
    cachePath: '/var/cache/pacman/pkg',
    args: ['-Sc', '--noconfirm']
  },
  {
    id: 'apk',
    binary: 'apk',
    title: 'Cache do APK',
    description: 'Limpa o cache de pacotes do Alpine. Nada instalado é afetado.',
    cachePath: '/var/cache/apk',
    args: ['cache', 'clean']
  }
];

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

// Função pura (verificador injetado) para testar a detecção sem depender do host.
function pickPackageManager(has) {
  return PACKAGE_MANAGERS.find(manager => has(manager.binary)) || null;
}

function packageManager() {
  return pickPackageManager(hasCommand);
}

/**
 * Sugestões de limpeza segura. A sugestão de cache de pacotes usa o
 * gerenciador da distro detectada (apt, dnf, zypper, pacman ou apk).
 */
function buildSuggestions() {
  const manager = packageManager();

  const suggestions = [
    {
      id: 'journal',
      title: 'Logs do systemd-journald',
      description: 'Mantém apenas os 100 MB mais recentes do journal.',
      measure: () => duBytes('/var/log/journal')
    }
  ];

  if (manager) {
    suggestions.push({
      id: manager.id,
      title: manager.title,
      description: manager.description,
      measure: () => duBytes(manager.cachePath)
    });
  }

  suggestions.push(
    {
      id: 'tmp',
      title: 'Arquivos antigos em /tmp',
      description: 'Remove apenas itens com mais de 7 dias. Sessões ativas são preservadas.',
      measure: () => duBytes('/tmp')
    },
    {
      id: 'snaps',
      title: 'Revisões antigas de snaps',
      description: 'Remove revisões desativadas que ainda ocupam espaço.',
      count: true,
      measure: countDisabledSnaps
    }
  );

  return suggestions;
}

/**
 * GET /api/disk/suggestions — Itens seguros para liberar espaço.
 */
router.get('/suggestions', async (req, res) => {
  const suggestions = await Promise.all(buildSuggestions().map(async def => {
    const value = await def.measure();
    return def.count
      ? { id: def.id, title: def.title, description: def.description, count: value, sizeBytes: null, canClean: value > 0 }
      : { id: def.id, title: def.title, description: def.description, sizeBytes: value, canClean: true };
  }));

  res.json({ success: true, suggestions });
});

const CLEANERS = {
  journal: {
    label: 'Journal',
    run: async () => {
      await exec('journalctl', ['--vacuum-size=100M'], { timeout: 60000 });
      return 'Journal limitado a 100 MB';
    }
  },
  tmp: {
    label: 'Arquivos antigos em /tmp',
    run: async () => {
      await exec('find', ['/tmp', '-mindepth', '1', '-maxdepth', '1', '-mtime', '+7', '-exec', 'rm', '-rf', '{}', '+'], { timeout: 60000 });
      return 'Itens com mais de 7 dias removidos';
    }
  },
  snaps: {
    label: 'Revisões antigas de snaps',
    run: async () => {
      const { stdout } = await exec('snap', ['list', '--all'], { timeout: 10000 });
      const disabled = stdout
        .split('\n')
        .map(line => line.trim().split(/\s+/))
        .filter(parts => parts.length >= 3 && parts.includes('disabled'));

      let removed = 0;
      for (const parts of disabled) {
        const [name, , revision] = parts;
        try {
          await exec('snap', ['remove', name, `--revision=${revision}`], { timeout: 60000 });
          removed += 1;
        } catch {
          // Revisão pode estar em uso
        }
      }
      return `${removed} revisão(ões) removida(s)`;
    }
  }
};

function buildCleaners() {
  const cleaners = { ...CLEANERS };
  const manager = packageManager();

  if (manager) {
    cleaners[manager.id] = {
      label: manager.title,
      run: async () => {
        await exec(manager.binary, manager.args, { timeout: 120000 });
        return `${manager.title} limpo`;
      }
    };
  }

  return cleaners;
}

/**
 * POST /api/disk/cleanup — Executa apenas alvos conhecidos.
 */
router.post('/cleanup', async (req, res) => {
  const target = req.body && req.body.target;
  const cleaners = buildCleaners();
  const ids = target === 'all' ? Object.keys(cleaners) : [target];

  if (!ids.every(id => Object.prototype.hasOwnProperty.call(cleaners, id))) {
    return res.status(400).json({ success: false, error: 'Alvo de limpeza inválido' });
  }

  // Valida o alvo primeiro (400) e só então exige root (403).
  if (requireRoot(res)) return;

  const results = [];
  for (const id of ids) {
    const cleaner = cleaners[id];
    try {
      results.push({ id, label: cleaner.label, ok: true, detail: await cleaner.run() });
    } catch (err) {
      results.push({ id, label: cleaner.label, ok: false, detail: (err.stderr || err.message || '').trim() });
    }
  }

  const failed = results.filter(result => !result.ok);
  // A requisição foi processada mesmo com etapas falhando: `success` fica true
  // e `partial`/`results` dizem o que falhou, para a UI mostrar os detalhes.
  res.json({
    success: true,
    partial: failed.length > 0,
    message: failed.length === 0
      ? 'Limpeza concluída.'
      : `Limpeza parcial: ${failed.length} etapa(s) falharam.`,
    results
  });
});

module.exports = {
  register(app) {
    app.use('/api/disk', router);
  },
  router,
  _internals: { pickPackageManager, packageManagers: PACKAGE_MANAGERS }
};
