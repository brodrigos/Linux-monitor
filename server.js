const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');

const app = express();
const server = http.createServer(app);

// Configuração base
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Registra módulos
app.use(require('./modules/status'));
app.use(require('./modules/system'));
app.use(require('./modules/memory'));
app.use(require('./modules/disk'));
app.use(require('./modules/apps'));
app.use(require('./modules/backup'));
app.use(require('./modules/remote-access'));

// WebSocket SSH
require('./ws-ssh')(server);

// Inicia servidor
server.listen(3032, () => {
  console.log('Linux-monitor running on port 3032');
});
