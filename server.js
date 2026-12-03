const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { isRoot } = require('./modules/privileges');

const DATA_DIR = process.env.DATA_DIR || __dirname;
const PORT = Number(process.env.PORT) || 3032;
const HOST = process.env.HOST || '0.0.0.0';
const TOKEN_FILE = path.join(DATA_DIR, '.panel-token');

function loadOrCreateToken() {
  if (process.env.PANEL_TOKEN) return process.env.PANEL_TOKEN.trim();

  try {
    const stored = fs.readFileSync(TOKEN_FILE, 'utf-8').trim();
    if (stored) return stored;
  } catch {
    // Arquivo ainda não existe
  }

  const token = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(TOKEN_FILE, `${token}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(TOKEN_FILE, 0o600);
  } catch {
    // Ignorar
  }
  console.log(`[auth] Token de acesso criado em ${TOKEN_FILE}`);
  return token;
}

// O padrão é sem token: o painel abre direto. Para exigir token, defina
// PANEL_AUTH=on — ou apenas PANEL_TOKEN, que liga a autenticação sozinho.
// PANEL_AUTH=off desliga explicitamente, mesmo com PANEL_TOKEN definido.
const AUTH_OFF_VALUES = ['off', 'disabled', 'none', 'false', '0', 'no'];
const AUTH_SETTING = String(process.env.PANEL_AUTH || '').trim().toLowerCase();
const AUTH_DISABLED = AUTH_SETTING
  ? AUTH_OFF_VALUES.includes(AUTH_SETTING)
  : !String(process.env.PANEL_TOKEN || '').trim();

const AUTH_TOKEN = AUTH_DISABLED ? '' : loadOrCreateToken();

function tokenFromRequest(req) {
  const header = req.get('authorization') || '';
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
  if (typeof req.query.token === 'string') return req.query.token;
  return '';
}

function tokensMatch(provided) {
  if (!provided) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(AUTH_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const app = express();
const server = http.createServer(app);

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  next();
});

// Autenticação por token em toda a API. O frontend guarda o token e envia via
// header Authorization; links de download e EventSource usam ?token=.
app.use('/api', (req, res, next) => {
  if (AUTH_DISABLED) return next();
  if (!tokensMatch(tokenFromRequest(req))) {
    return res.status(401).json({ success: false, error: 'Token de acesso inválido ou ausente' });
  }
  next();
});

app.get('/api/auth/verify', (req, res) => {
  res.json({ success: true, authDisabled: AUTH_DISABLED });
});

app.use(express.static(path.join(__dirname, 'public')));

// Módulos registrados explicitamente: ordem determinística e erro visível
// se algum módulo estiver quebrado.
const MODULES = ['status', 'system', 'apps', 'disk', 'memory', 'backup', 'remote-access'];
for (const name of MODULES) {
  require(`./modules/${name}`).register(app);
}

function start() {
  server.listen(PORT, HOST, () => {
    console.log(`Linux-monitor server running on http://${HOST}:${PORT}`);
    if (!isRoot()) {
      console.warn('[root] SEM ROOT — limpeza de disco, remoção de apps, cache do kernel, serviços e backup/SMB vão falhar. Instale com sudo ./install.sh (serviço root) ou rode com sudo node server.js.');
    }
    if (AUTH_DISABLED) {
      console.warn('[auth] SEM TOKEN — o painel está aberto para qualquer um que alcance esta porta (inclusive ações destrutivas). Para exigir token: PANEL_AUTH=on.');
    } else if (!process.env.PANEL_TOKEN) {
      console.log(`[auth] Use o token em ${TOKEN_FILE} (ex.: sudo cat ${TOKEN_FILE}) para entrar no painel`);
    }
  });
}

if (require.main === module) {
  start();
}

module.exports = { app, server, start };
