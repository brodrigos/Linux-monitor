const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const SERVER = '192.168.1.101';
const DEPLOY_DIR = path.join(process.env.HOME, 'linux-monitor-deploy-' + Date.now());

try {
  // Criar dir temporário no servidor
  execSync(`ssh ${SERVER} "mkdir -p ${DEPLOY_DIR}"`, { stdio: 'ignore' });

  // Copiar cada arquivo via SSH heredoc
  const files = {
    'server.js': `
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
`,
    'ws-ssh.js': `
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
`,
    'ecosystem.config.js': `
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
`
  };

  // Copia cada arquivo via SSH heredoc
  Object.entries(files).forEach((filename, content) => {
    execSync(
      `ssh ${SERVER} "cat > ${DEPLOY_DIR}/${filename} << 'HEREDOC_EOF'\n${content}\nHEREDOC_EOF"`,
      { stdio: 'ignore' }
    );
  });

  // Copia módulos
  const modulesDir = path.join(__dirname, 'modules');
  if (fs.existsSync(modulesDir)) {
    const moduleFiles = fs.readdirSync(modulesDir).filter(f => f.endsWith('.js'));
    moduleFiles.forEach(filename => {
      const content = fs.readFileSync(path.join(modulesDir, filename), 'utf-8');
      execSync(
        `ssh ${SERVER} "mkdir -p ${DEPLOY_DIR}/modules && cat > ${DEPLOY_DIR}/modules/${filename} << 'HEREDOC_EOF'\n${content}\nHEREDOC_EOF"`,
        { stdio: 'ignore' }
      );
    });
  }

  // Deploy final
  execSync(
    `ssh ${SERVER} "
      cd /home/linux-monitor/Linux-monitor
      mkdir -p modules
      
      # Backup antigo
      if [ -f server.js ]; then
        mkdir -p backup-\$(date +%Y%m%d%H%M%S)
        cp server.js backup-\$(date +%Y%m%d%H%M%S)/
        [ -d modules ] && cp -r modules backup-\$(date +%Y%m%d%H%M%S)/
      fi
      
      # Deploy
      cp ${DEPLOY_DIR}/server.js .
      cp ${DEPLOY_DIR}/ws-ssh.js .
      cp ${DEPLOY_DIR}/ecosystem.config.js .
      
      mkdir -p modules
      for f in ${DEPLOY_DIR}/modules/*.js; do
        cp \${f} modules/\$(basename \${f})
      done
      
      # Reiniciar
      pm2 restart linux-monitor || pm2 start ecosystem.config.js
      
      echo 'Deploy concluído com sucesso!'
    `"
  );

  // Limpar
  execSync(`ssh ${SERVER} "rm -rf ${DEPLOY_DIR}"`, { stdio: 'ignore' });

  console.log('✅ Deploy concluído com sucesso!');
} catch (err) {
  console.error('❌ Erro no deploy:', err.message);
  process.exit(1);
}
