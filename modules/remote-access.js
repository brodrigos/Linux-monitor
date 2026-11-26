const express = require('express');
const { spawn } = require('child_process');
const router = express.Router();

/**
 * WebSocket SSH handler — tratado separadamente no server.js
 * Este módulo exporta apenas o router para o plugin-manager
 */

router.get('/api/ssh', (req, res) => {
  res.json({
    message: 'WebSocket SSH handler',
    description: 'Use ws://<host>:3032/ssh para conexão WebSocket SSH'
  });
});

module.exports = {
  register(app) {
    app.use('/api/ssh', router);
    if (!app.plugins) app.plugins = new (require('./plugin-manager')).default(app);
    app.plugins.registerPlugin({
      name: 'remote-access',
      version: '1.0.0',
      description: 'Acesso remoto via SSH',
      routes: [
        'GET /api/ssh'
      ]
    });
  },
  router
};
