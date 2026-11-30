const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const { spawn } = require('child_process');
const PluginManager = require('./modules/plugin-manager');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

// Middlewares
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// Plugin manager
PluginManager.register(app);

// Auto-discover plugins
app.plugins.discoverAndRegister(__dirname + '/modules');

// WebSocket SSH
io.on('connection', (socket) => {
  let ssh;

  socket.on('ssh', (data) => {
    const { command, type } = data;

    if (type === 'init') {
      ssh = spawn('ssh', [
        '-o', 'StrictHostKeyChecking=no',
        '-o', 'UserKnownHostsFile=/dev/null',
        data.user + '@' + data.host
      ], {
        stdio: ['pipe', 'pipe', 'pipe']
      });

      ssh.stdin.write(command + '\n');

      ssh.stdout.on('data', (data) => {
        socket.emit('ssh-output', data.toString());
      });

      ssh.stderr.on('data', (data) => {
        socket.emit('ssh-error', data.toString());
      });

      ssh.on('close', (code) => {
        socket.emit('ssh-close', { code });
      });
    }

    if (ssh && type === 'exec') {
      ssh.stdin.write(command + '\n');
    }
  });

  socket.on('disconnect', () => {
    if (ssh) {
      ssh.kill();
    }
  });
});

// Serve index
server.listen(3032, () => {
  console.log('Linux-monitor server running on port 3032');
});
