const { execSync } = require('child_process');

const MEMOS_URL = 'http://192.168.1.130:8088';
const MEMOS_API = `${MEMOS_URL}/api`;
const SERVER = '192.168.1.101';

// Salvar memória sobre o deploy falhado
function saveDeployIssue() {
  const content = "Deploy falhou para 192.168.1.101 - conexão SSH lenta/inacessível. Servidor pode estar sobrecarregado ou com problemas de rede. Tentativas de scp/ssh estão timeout. Usuário precisa verificar acessibilidade do servidor.";
  
  execSync(`curl -X POST -H "Content-Type: application/json" -d '{"content":"${content}","category":"deploy"}' ${MEMOS_API}/memory`, { stdio: 'ignore' });
  
  console.log('Memória salva sobre deploy issue.');
}

// Verificar se servidor está online
function checkServer() {
  try {
    execSync(`ping -c 1 ${SERVER}`, { stdio: 'ignore' });
    console.log('✅ Servidor 192.168.1.101 está online');
    return true;
  } catch (e) {
    console.log('❌ Servidor 192.168.1.101 está OFFLINE');
    return false;
  }
}

// Verificar SSH
function checkSSH() {
  try {
    execSync(`ssh -o ConnectTimeout=5 -o StrictHostKeyChecking=no ${SERVER} "echo OK"`, { 
      stdio: ['ignore', 'pipe', 'ignore'] 
    });
    console.log('✅ SSH funciona para 192.168.1.101');
    return true;
  } catch (e) {
    console.log('❌ SSH falha para 192.168.1.101');
    console.log('   Erro:', e.message);
    return false;
  }
}

// Main
console.log('🔍 Verificando estado do servidor...');
checkServer();
checkSSH();
saveDeployIssue();
