#!/bin/bash
set -e

SERVER="192.168.1.101"
REMOTE_DIR="/home/linux-monitor/Linux-monitor"
DEPLOY_DIR="/tmp/linux-monitor-deploy-$(date +%s)"

# Limpar deploy anterior se existir
ssh ${SERVER} "rm -rf ${DEPLOY_DIR}"

# Criar dir temporário no servidor
ssh ${SERVER} "mkdir -p ${DEPLOY_DIR}"

# Copiar cada arquivo via scp/ssh
# server.js
cat > /tmp/linux-monitor-deploy-server.js << 'SERVEREOF'
const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');

const app = express();
const server = http.createServer(app);

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use(require('./modules/status'));
app.use(require('./modules/system'));
app.use(require('./modules/memory'));
app.use(require('./modules/disk'));
app.use(require('./modules/apps'));
app.use(require('./modules/backup'));
app.use(require('./modules/remote-access'));

require('./ws-ssh')(server);

server.listen(3032, () => {
  console.log('Linux-monitor running on port 3032');
});
SERVEREOF
scp /tmp/linux-monitor-deploy-server.js ${SERVER}:${DEPLOY_DIR}/server.js

# ws-ssh.js
cat > /tmp/linux-monitor-deploy-ws-ssh.js << 'WSSEOF'
const express = require('express');
const WebSocket = require('ws');
const { spawn } = require('child_process');
const { initSSHWebSocket } = require('./ws-ssh');

const wss = new WebSocket.Server({ server, path: '/ws/ssh' });

wss.on('connection', (ws, req) => {
  const params = new URL(req.url, 'http://localhost').searchParams;
  const host = params.get('host');
  const port = parseInt(params.get('port') || 22);
  const username = params.get('username');
  const password = params.get('password');
  const cols = parseInt(params.get('cols') || 80);
  const rows = parseInt(params.get('rows') || 24);

  if (!host || !username || !password) {
    ws.send('Erro: host, username e password são obrigatórios');
    ws.close();
    return;
  }

  const ssh = spawn('sshpass', [
    '-p', password,
    '-f',
    '-o', 'StrictHostKeyChecking=no',
    'ssh',
    '-p', String(port),
    username + '@' + host,
    '-t', '-t',
    '-o', 'RequestTTY=yes'
  ]);

  ws.on('message', (msg) => {
    const data = Buffer.from(msg.toString());
    ssh.stdin.write(data);
  });

  ssh.stdout.on('data', (data) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(data.toString());
    }
  });

  ssh.stderr.on('data', (data) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send('stderr: ' + data.toString());
    }
  });

  ssh.on('close', (code) => {
    ws.close();
  });

  ws.on('close', () => {
    ssh.kill();
  });

  ws.on('error', (err) => {
    ssh.kill();
  });

  ws.on('resize', (data) => {
    ssh.resize(data.cols, data.rows);
  });
});

module.exports = { initSSHWebSocket: () => {} };
WSSEOF
scp /tmp/linux-monitor-deploy-ws-ssh.js ${SERVER}:${DEPLOY_DIR}/ws-ssh.js

# ecosystem.config.js
cat > /tmp/linux-monitor-deploy-ecosystem.js << 'ECSEOF'
module.exports = {
  apps: [{
    name: 'linux-monitor',
    script: 'server.js',
    cwd: '/home/linux-monitor/Linux-monitor',
    instances: 1,
    exec_mode: 'fork',
    max_memory_restart: '1G',
    env: {
      NODE_ENV: 'production',
      PORT: 3032
    },
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
    error_file: '/home/linux-monitor/logs/linux-monitor/error.log',
    out_file: '/home/linux-monitor/logs/linux-monitor/out.log',
    pid_file: '/home/linux-monitor/logs/linux-monitor/linux-monitor.pid'
  }]
};
ECSEOF
scp /tmp/linux-monitor-deploy-ecosystem.js ${SERVER}:${DEPLOY_DIR}/ecosystem.config.js

# Copiar todos os módulos
mkdir -p /tmp/linux-monitor-deploy-modules
cp C:/Users/rodsi/Documents/deepseek-harness/default-workspace/Linux-monitor/modules/*.js /tmp/linux-monitor-deploy-modules/
scp -r /tmp/linux-monitor-deploy-modules/* ${SERVER}:${DEPLOY_DIR}/modules/

# Deploy no servidor
ssh ${SERVER} "
  set -e
  
  # Backup do antigo
  if [ -f /home/linux-monitor/Linux-monitor/server.js ]; then
    BACKUP_DIR=\"\${DEPLOY_DIR//tmp/backup-\$(date +%Y%m%d%H%M%S)}\"
    mkdir -p \$BACKUP_DIR
    cp /home/linux-monitor/Linux-monitor/server.js \$BACKUP_DIR/
    cp /home/linux-monitor/Linux-monitor/ws-ssh.js \$BACKUP_DIR/ 2>/dev/null || true
    cp /home/linux-monitor/Linux-monitor/ecosystem.config.js \$BACKUP_DIR/ 2>/dev/null || true
    if [ -d /home/linux-monitor/Linux-monitor/modules ]; then
      cp -r /home/linux-monitor/Linux-monitor/modules/\* \$BACKUP_DIR/modules/ 2>/dev/null || true
    fi
    echo 'Backup antigo feito em: \$BACKUP_DIR'
  fi
  
  # Copiar arquivos novos
  cp ${DEPLOY_DIR}/server.js /home/linux-monitor/Linux-monitor/
  cp ${DEPLOY_DIR}/ws-ssh.js /home/linux-monitor/Linux-monitor/
  cp ${DEPLOY_DIR}/ecosystem.config.js /home/linux-monitor/Linux-monitor/
  
  mkdir -p /home/linux-monitor/Linux-monitor/modules
  cp ${DEPLOY_DIR}/modules/*.js /home/linux-monitor/Linux-monitor/modules/
  
  # Verificar se PM2 está instalado
  if ! command -v pm2 &> /dev/null; then
    echo '⚠️ PM2 não encontrado, instalando...'
    npm install -g pm2
  fi
  
  # Reiniciar
  cd /home/linux-monitor/Linux-monitor
  pm2 restart linux-monitor 2>/dev/null || pm2 start ecosystem.config.js
  
  echo '✅ Deploy concluído com sucesso!'
  echo '📋 Status PM2:'
  pm2 status
"

# Limpar arquivos temporários
rm -rf /tmp/linux-monitor-deploy-*.js /tmp/linux-monitor-deploy-modules
