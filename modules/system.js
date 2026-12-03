const express = require('express');
const { execFile } = require('child_process');
const { promisify } = require('util');
const si = require('systeminformation');
const { systemctl, isUnavailable } = require('./systemctl');
const { requireRoot } = require('./privileges');
const router = express.Router();

const exec = promisify(execFile);

const UNIT_NAME = /^[A-Za-z0-9@:_.\-]+$/;

const ACTION_LABELS = {
  start: 'iniciado',
  stop: 'parado',
  restart: 'reiniciado'
};

/**
 * Converte a saída de `systemctl list-units` em Map.
 * Aceita o formato moderno (--plain) e o antigo, com marcador ● / ×,
 * cabeçalho UNIT/LOAD/ACTIVE/SUB e rodapé "N loaded units listed".
 */
function parseServiceList(output) {
  const services = new Map();

  String(output || '').split('\n').forEach(rawLine => {
    const line = rawLine.replace(/^[^\p{L}\p{N}@:._/-]+/u, '').trim();
    if (!line) return;
    if (/^UNIT\s+LOAD\s+ACTIVE\s+SUB\s+DESCRIPTION/i.test(line)) return;
    if (/^(\d+\s+loaded units listed|To show all installed|Pass --all)/i.test(line)) return;

    const match = line.match(/^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
    if (!match) return;
    const [, name, load, active, sub, description] = match;
    if (!name.endsWith('.service')) return;

    if (!services.has(name)) {
      services.set(name, { name, description: description || '', load, active, sub });
    }
  });

  return services;
}

/**
 * Tenta `--plain` (systemd novo) e cai para variantes aceitas por systemd antigo.
 */
async function listServiceUnits(execute = systemctl) {
  const base = ['list-units', '--type=service', '--all', '--no-pager'];
  const attempts = [
    [...base, '--no-legend', '--plain'],
    [...base, '--no-legend'],
    base
  ];

  let lastError = null;
  for (const args of attempts) {
    try {
      const { stdout } = await execute(args);
      return { stdout, error: null, unavailable: false };
    } catch (err) {
      lastError = err;
      if (isUnavailable(err)) {
        return { stdout: err.stdout || '', error: err, unavailable: true };
      }
      if (err.stdout) return { stdout: err.stdout, error: err, unavailable: false };
    }
  }

  return { stdout: '', error: lastError, unavailable: false };
}

/**
 * Unidades em falha podem não aparecer em `list-units --all` em versões antigas.
 */
async function listFailedUnits(execute = systemctl) {
  const attempts = [
    ['list-units', '--type=service', '--state=failed', '--no-pager', '--no-legend', '--plain'],
    ['list-units', '--type=service', '--state=failed', '--no-pager', '--no-legend'],
    ['list-units', '--failed', '--type=service', '--no-pager', '--no-legend']
  ];

  for (const args of attempts) {
    try {
      const { stdout } = await execute(args);
      return stdout;
    } catch (err) {
      if (err.stdout) return err.stdout;
      if (isUnavailable(err)) return '';
    }
  }

  return '';
}

/**
 * Marca como `failed` quem falhou e adiciona unidades ausentes da listagem.
 */
function mergeFailedServices(services, failedOutput) {
  parseServiceList(failedOutput).forEach((unit, name) => {
    const existing = services.get(name);
    if (existing) {
      existing.active = 'failed';
      existing.sub = 'failed';
    } else {
      services.set(name, unit);
    }
  });

  return services;
}

/**
 * GET /api/services — Lista serviços systemd.
 * Uma única chamada a `systemctl list-units` evita centenas de processos.
 */
router.get('/services', async (req, res) => {
  try {
    const main = await listServiceUnits();
    if (main.unavailable) {
      return res.json({ success: true, available: false, services: [] });
    }

    const services = parseServiceList(main.stdout);
    // Consulta separada garante que falhas apareçam mesmo se a listagem
    // principal vier vazia ou não incluir unidades com falha.
    mergeFailedServices(services, await listFailedUnits());

    res.json({
      success: true,
      available: services.size > 0 || !main.error,
      services: [...services.values()].sort((a, b) => a.name.localeCompare(b.name))
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message, services: [] });
  }
});

/**
 * POST /api/service/action — Inicia, para ou reinicia um serviço
 */
router.post('/service/action', async (req, res) => {
  const { action, service } = req.body || {};

  if (!action || !service) {
    return res.status(400).json({ success: false, error: 'action e service são obrigatórios' });
  }
  if (!Object.prototype.hasOwnProperty.call(ACTION_LABELS, action)) {
    return res.status(400).json({ success: false, error: 'action deve ser start, stop ou restart' });
  }
  if (!UNIT_NAME.test(service)) {
    return res.status(400).json({ success: false, error: 'Nome de serviço inválido' });
  }

  // Valida a entrada primeiro (400) e só então exige root (403).
  if (requireRoot(res)) return;

  try {
    await systemctl([action, service], { timeout: 30000 });
    res.json({ success: true, message: `Serviço ${service} ${ACTION_LABELS[action]}.` });
  } catch (err) {
    const detail = (err.stderr || err.message || '').trim();
    res.status(500).json({ success: false, error: detail || `Não foi possível executar ${action} em ${service}` });
  }
});

/**
 * GET /api/processes — Lista processos ordenados por CPU
 */
router.get('/processes', async (req, res) => {
  try {
    const data = await si.processes();
    const list = Array.isArray(data) ? data : (data.list || []);
    const processes = list
      .map(proc => ({
        pid: proc.pid,
        name: proc.name,
        user: proc.user,
        cpu: proc.cpu,
        mem: proc.mem,
        memRss: proc.memRss,
        state: proc.state
      }))
      .sort((a, b) => b.cpu - a.cpu);

    res.json({ success: true, processes });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message, processes: [] });
  }
});

/**
 * POST /api/process/action — Envia sinal para um processo
 */
router.post('/process/action', async (req, res) => {
  const pid = Number(req.body && req.body.pid);
  const signal = req.body && req.body.signal ? String(req.body.signal) : '15';

  if (!Number.isInteger(pid) || pid <= 0) {
    return res.status(400).json({ success: false, error: 'pid inválido' });
  }
  if (pid === 1 || pid === process.pid) {
    return res.status(400).json({ success: false, error: 'Este processo é protegido e não pode ser finalizado' });
  }

  // Aceita o número, o nome curto (usado pela interface) e o nome completo
  // (`SIGTERM`), para o botão de finalizar processo funcionar.
  const signals = {
    '1': 'HUP', '2': 'INT', '9': 'KILL', '15': 'TERM',
    HUP: 'HUP', INT: 'INT', KILL: 'KILL', TERM: 'TERM',
    SIGHUP: 'HUP', SIGINT: 'INT', SIGKILL: 'KILL', SIGTERM: 'TERM'
  };
  const normalizedSignal = signals[signal];
  if (!normalizedSignal) {
    return res.status(400).json({ success: false, error: 'Sinal não permitido' });
  }

  // Encerrar um processo do próprio usuário não precisa de root: o `kill`
  // roda com a identidade do painel e o kernel autoriza o dono do processo.
  try {
    await exec('kill', [`-${normalizedSignal}`, String(pid)], { timeout: 5000 });
    res.json({ success: true, message: `Processo ${pid} finalizado.` });
  } catch (err) {
    res.status(500).json({ success: false, error: (err.stderr || err.message || '').trim() });
  }
});

module.exports = {
  register(app) {
    app.use('/api', router);
  },
  router,
  _internals: { parseServiceList, listServiceUnits, listFailedUnits, mergeFailedServices }
};
