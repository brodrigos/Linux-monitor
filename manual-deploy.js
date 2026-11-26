const { execSync } = require('child_process');

const SERVER = '192.168.1.101';
const DEPLOY_DIR = '/tmp/linux-monitor-deploy-manual';

// Verificar conectividade
function checkConnectivity() {
  console.log('🔍 Verificando conectividade com 192.168.1.101...');
  
  // Ping
  try {
    execSync(`ping -c 1 ${SERVER} > /dev/null 2>&1`, { stdio: 'ignore' });
    console.log('✅ Ping OK');
  } catch (e) {
    console.log('❌ Ping falhou');
    return false;
  }
  
  // SSH timeout 5s
  try {
    execSync(`ssh -o ConnectTimeout=5 -o StrictHostKeyChecking=no ${SERVER} "echo OK"`, 
      { stdio: ['ignore', 'pipe', 'ignore'] });
    console.log('✅ SSH OK');
    return true;
  } catch (e) {
    console.log('❌ SSH falhou:', e.message);
    return false;
  }
}

// Deploy manual
function deploy() {
  console.log('📦 Iniciando deploy manual...');
  
  const commands = `
    # Criar dir temporário
    mkdir -p ${DEPLOY_DIR}/modules
    
    # Copiar server.js
    cat > ${DEPLOY_DIR}/server.js << 'EOF'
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
EOF

    # Copiar ws-ssh.js
    cat > ${DEPLOY_DIR}/ws-ssh.js << 'EOF'
const WebSocket = require('ws');
const { spawn } = require('child_process');

const wss = new WebSocket.Server({ path: '/ws/ssh' });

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
    '-p', password, '-f',
    '-o', 'StrictHostKeyChecking=no',
    'ssh', '-p', String(port),
    username + '@' + host,
    '-t', '-t',
    '-o', 'RequestTTY=yes'
  ]);

  ws.on('message', (msg) => {
    ssh.stdin.write(msg.toString());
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
EOF

    # Copiar ecosystem.config.js
    cat > ${DEPLOY_DIR}/ecosystem.config.js << 'EOF'
module.exports = {
  apps: [{
    name: 'linux-monitor',
    script: 'server.js',
    cwd: '/home/linux-monitor/Linux-monitor',
    instances: 1,
    exec_mode: 'fork',
    max_memory_restart: '1G',
    env: { NODE_ENV: 'production', PORT: 3032 },
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
    error_file: '/home/linux-monitor/logs/linux-monitor/error.log',
    out_file: '/home/linux-monitor/logs/linux-monitor/out.log',
    pid_file: '/home/linux-monitor/logs/linux-monitor/linux-monitor.pid'
  }]
};
EOF

    echo "Deploy files copied to ${DEPLOY_DIR}"
  `;
  
  console.log('Comando para executar no servidor:');
  console.log('--------------------------------');
  console.log(commands);
  console.log('--------------------------------');
}

// Main
const args = process.argv.slice(2);
const command = args[0];

switch (command) {
  case 'check':
    checkConnectivity();
    break;
  case 'deploy':
    deploy();
    break;
  default:
    console.log('Usage: node manual-deploy.js <check|deploy>');
    console.log('  check   - Verifica conectividade com 192.168.1.101');
    console.log('  deploy  - Gera script de deploy manual para o servidor');
}
