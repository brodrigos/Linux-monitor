const express = require('express');
const { execSync } = require('child_process');
const si = require('systeminformation');
const router = express.Router();

/**
 * GET /api/services — Lista serviços systemd
 */
router.get('/api/services', (req, res) => {
  try {
    const services = [];

    // Usa systemctl list-units para listar todos
    let output;
    try {
      output = execSync('systemctl list-units --type=service --all --no-pager --no-legend 2>/dev/null || echo ""', { encoding: 'utf-8' });
    } catch {
      output = '';
    }

    const lines = output.trim().split('\n').filter(Boolean);
    const serviceDetails = {};

    lines.forEach(line => {
      const parts = line.split(/\s+/);
      if (parts.length >= 3) {
        const name = parts[0];
        const state = parts[3];
        serviceDetails[name] = { name, state: state || 'unknown' };
      }
    });

    // Usa systemctl show para obter detalhes
    Object.keys(serviceDetails).forEach(name => {
      try {
        const showOutput = execSync(`systemctl show ${name} --property=ExecStart,ActiveState,SubState,LoadState,Description 2>/dev/null || echo ""`, { encoding: 'utf-8' });
        const details = serviceDetails[name];
        const lines2 = showOutput.trim().split('\n');

        lines2.forEach(line => {
          const parts = line.split('=');
          if (parts.length === 2) {
            details[parts[0]] = parts[1];
          }
        });
      } catch {
        // Silencia erros
      }
    });

    // Usa systeminformation como fallback
  } catch (err) {
    res.json({ error: err.message, services: [] });
  }
});

/**
 * POST /api/service/action — Inicia, para ou reinicia serviço
 */
router.post('/api/service/action', (req, res) => {
  try {
    const { action, service } = req.body;

    if (!action || !service) {
      return res.status(400).json({ error: 'action e service são obrigatórios' });
    }

    const validActions = ['start', 'stop', 'restart'];
    if (!validActions.includes(action)) {
      return res.status(400).json({ error: 'action deve ser start, stop ou restart' });
    }

    execSync(`systemctl ${action} ${service}`, { stdio: 'ignore' });

    res.json({
      success: true,
      message: `Serviço ${service} ${action}dido`
    });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

/**
 * GET /api/processes — Lista processos com CPU e memória
 * Fixed: si.processes() returns an object in systeminformation v5+, not an array.
 * The object has { cpu: [...], memRightNow: [...], pids: {...} }
 */
router.get('/api/processes', async (req, res) => {
  try {
    const processesObj = await si.processes();
    // si.processes() returns { all, running, blocked, sleeping, unknown, list } in v5.33.19
    // Process list is in .list, not .cpu
    const processes = Array.isArray(processesObj) ? processesObj : (processesObj.list || []);
    res.json(processes.sort((a, b) => b.cpu - a.cpu));
  } catch (err) {
    res.json({ error: err.message, processes: [] });
  }
});

/**
 * POST /api/process/action — Mata processo
 */
router.post('/api/process/action', (req, res) => {
  try {
    const { pid, signal = 15 } = req.body;

    if (!pid) {
      return res.status(400).json({ error: 'pid é obrigatório' });
    }

    // Tenta sinal normal, depois kill -9
    try {
      execSync(`kill -${signal} ${pid}`, { stdio: 'ignore' });
    } catch {
      try {
        execSync(`kill -9 ${pid}`, { stdio: 'ignore' });
      } catch {
        return res.json({ error: `Não foi possível matar o PID ${pid}`, success: false });
      }
    }

    res.json({
      success: true,
      message: `Processo ${pid} finalizado`
    });
  } catch (err) {
    res.json({ error: err.message, success: false });
  }
});

module.exports = {
  register(app) {
    app.use('/api/system', router);
    if (!app.plugins) app.plugins = new (require('./plugin-manager')).default(app);
    app.plugins.registerPlugin({
      name: 'system',
      version: '1.0.0',
      description: 'Gerenciamento de serviços e processos',
      routes: [
        'GET /api/system/services',
        'POST /api/system/service/action',
        'GET /api/system/processes',
        'POST /api/system/process/action'
      ]
    });
  },
  router
};
