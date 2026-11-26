import http from 'http';

const MEMOS_URL = 'http://192.168.1.130:8088';

function postJSON(path, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({
      hostname: '192.168.1.130',
      port: 8088,
      path,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { resolve(data); }
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function get(path) {
  return new Promise((resolve, reject) => {
    http.get(`http://192.168.1.130:8088${path}`, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { resolve(data); }
      });
    }).on('error', reject);
  });
}

async function queryMemOS(term, limit = 5) {
  const res = await postJSON('/query', { query: term, limit });
  console.log(`📋 Query "${term}":`);
  console.log(JSON.stringify(res, null, 2));
}

async function listMemos() {
  const res = await get('/memories?limit=10');
  console.log('📋 Últimas 10 memórias:');
  console.log(JSON.stringify(res, null, 2));
}

async function searchServers() {
  const res = await postJSON('/query', { query: '192.168.1.101 linux-monitor', limit: 10 });
  console.log('🔍 Memos sobre Linux-monitor:');
  console.log(JSON.stringify(res, null, 2));
}

async function searchSSH() {
  const res = await postJSON('/query', { query: 'ssh 192.168.1.101', limit: 10 });
  console.log('🔍 Memos sobre SSH:');
  console.log(JSON.stringify(res, null, 2));
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  const term = args[1];

  switch (cmd) {
    case 'query': await queryMemOS(term, parseInt(args[2]) || 5); break;
    case 'list': await listMemos(); break;
    case 'servers': await searchServers(); break;
    case 'ssh': await searchSSH(); break;
    default:
      console.log('Usage: node memos-client.mjs <query|list|servers|ssh>');
      console.log('  query <term> [limit]');
      console.log('  list');
      console.log('  servers');
      console.log('  ssh');
  }
}

main().catch(console.error);
