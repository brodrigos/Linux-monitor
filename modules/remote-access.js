const express = require('express');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { systemctl, isUnavailable, unitState, installedUnits } = require('./systemctl');
const router = express.Router();

const run = promisify(execFile);

const SERVICES = {
  ssh: { label: 'SSH', binary: 'sshd', units: ['ssh', 'sshd'] },
  xrdp: { label: 'XRDP', binary: 'xrdp', units: ['xrdp'] },
  vnc: { label: 'VNC (x11vnc)', binary: 'x11vnc', units: ['x11vnc'] },
  novnc: { label: 'noVNC (websockify)', binary: 'websockify', units: ['websockify', 'novnc'] }
};

const ACTIONS = ['start', 'stop', 'restart'];
const ACTION_LABELS = { start: 'iniciado', stop: 'parado', restart: 'reiniciado' };
const NOT_INSTALLED = /not found|not loaded|No such file or directory/i;

async function isRunning(processName) {
  try {
    await run('pgrep', ['-x', processName], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * `installed` é o Set de units instaladas ou null quando não há systemd;
 * nesse caso as units candidatas são usadas como fallback.
 */
// `list-unit-files` devolve "xrdp.service"; as units candidatas são curtas.
function hasUnit(installed, unit) {
  return installed.has(unit) || installed.has(`${unit}.service`);
}

async function collectService(def, installed, deps = {}) {
  const getState = deps.unitState || unitState;
  const checkRunning = deps.isRunning || isRunning;
  const units = installed ? def.units.filter(unit => hasUnit(installed, unit)) : def.units;

  let state = 'unknown';
  for (const unit of units) {
    const current = await getState(unit);
    if (current !== 'unknown') {
      state = current;
      break;
    }
  }

  const processRunning = await checkRunning(def.binary);
  const running = state === 'active' || processRunning;
  // Com systemd, a lista de unit files é a fonte da verdade para "instalado";
  // sem systemd (null), resta o estado conhecido ou o processo em execução.
  const known = installed ? units.length > 0 : state !== 'unknown';

  return {
    label: def.label,
    installed: known || processRunning,
    running,
    state: running ? 'active' : state
  };
}

/**
 * GET /api/remote-access/status — Estado dos serviços de acesso remoto
 */
router.get('/status', async (req, res) => {
  try {
    const installed = await installedUnits();
    const entries = await Promise.all(
      Object.entries(SERVICES).map(async ([key, def]) => [key, await collectService(def, installed)])
    );
    res.json({ success: true, services: Object.fromEntries(entries) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message, services: {} });
  }
});

/**
 * POST /api/remote-access/:service/action — start | stop | restart
 */
router.post('/:service/action', async (req, res) => {
  const def = SERVICES[req.params.service];
  const action = req.body && req.body.action;

  if (!def) {
    return res.status(404).json({ success: false, error: 'Serviço de acesso remoto desconhecido' });
  }
  if (!ACTIONS.includes(action)) {
    return res.status(400).json({ success: false, error: 'action deve ser start, stop ou restart' });
  }

  let lastError = '';
  for (const unit of def.units) {
    try {
      await systemctl([action, unit], { timeout: 30000 });
      return res.json({
        success: true,
        message: `${def.label} ${ACTION_LABELS[action]}.`,
        service: await collectService(def, await installedUnits())
      });
    } catch (err) {
      lastError = (err.stderr || err.message || '').trim();
      if (isUnavailable(err)) break;
    }
  }

  const notInstalled = NOT_INSTALLED.test(lastError);
  res.status(notInstalled ? 400 : 500).json({
    success: false,
    error: notInstalled
      ? `${def.label} não está instalado ou não possui unit systemd neste servidor.`
      : (lastError || `Não foi possível controlar ${def.label}.`)
  });
});

module.exports = {
  register(app) {
    app.use('/api/remote-access', router);
  },
  router,
  _internals: { collectService, SERVICES }
};
