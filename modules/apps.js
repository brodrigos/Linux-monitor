const express = require('express');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { requireRoot } = require('./privileges');
const router = express.Router();

const run = promisify(execFile);
const PACKAGE_NAME = /^[a-z0-9][a-z0-9-]*$/;

/**
 * GET /api/apps — Lista pacotes snap instalados
 */
router.get('/', async (req, res) => {
  let stdout = '';
  let error = '';
  try {
    ({ stdout } = await run('snap', ['list'], { timeout: 10000, maxBuffer: 4 * 1024 * 1024 }));
  } catch (err) {
    if (err.code === 'ENOENT') {
      return res.json({ success: true, available: false, apps: [] });
    }
    // snap list sai com código != 0 quando a API está indisponível.
    stdout = err.stdout || '';
    error = (err.stderr || err.message || '').trim();
  }

  const lines = stdout.split('\n').map(line => line.trim()).filter(Boolean);
  const rows = lines[0] && /^Name\s/i.test(lines[0]) ? lines.slice(1) : lines;

  const apps = rows
    .map(line => {
      const parts = line.split(/\s+/);
      if (parts.length < 2) return null;
      return {
        name: parts[0],
        version: parts[1],
        revision: parts[2] || '',
        publisher: (parts[4] || '').replace(/^\[|\]$/g, ''),
        notes: parts.slice(5).join(' ')
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));

  const payload = { success: true, available: true, apps };
  // snap instalado mas sem resposta (daemon parado): explica em vez de
  // exibir "nenhum pacote" quando a saída veio vazia.
  if (!apps.length && error) payload.error = error;
  res.json(payload);
});

/**
 * POST /api/apps/remove — Remove um pacote snap
 */
router.post('/remove', async (req, res) => {
  const name = req.body && req.body.name;

  if (!name) {
    return res.status(400).json({ success: false, error: 'Nome do pacote é obrigatório' });
  }
  if (!PACKAGE_NAME.test(name)) {
    return res.status(400).json({ success: false, error: 'Nome de pacote inválido' });
  }

  // Valida o nome primeiro (400) e só então exige root (403).
  if (requireRoot(res)) return;

  try {
    await run('snap', ['remove', name], { timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
    res.json({ success: true, message: `Pacote ${name} removido.` });
  } catch (err) {
    const detail = (err.stderr || err.message || '').trim();
    res.status(500).json({ success: false, error: detail || `Não foi possível remover ${name}` });
  }
});

module.exports = {
  register(app) {
    app.use('/api/apps', router);
  },
  router
};
