/**
 * O painel precisa rodar como root para limpar disco, remover apps, limpar cache
 * do kernel, controlar serviços e montar SMB/backup. Sem root, as ações
 * privilegiadas respondem 403 com uma instrução clara em vez de falharem com
 * "permission denied" ou "Interactive authentication required".
 */
function isRoot() {
  if (typeof process.getuid !== 'function') return true;
  return process.getuid() === 0;
}

function requireRoot(res) {
  if (isRoot()) return false;

  res.status(403).json({
    success: false,
    error: 'Esta ação precisa do painel rodando como root. Instale com sudo ./install.sh (o serviço systemd roda como root) ou inicie com sudo node server.js.'
  });
  return true;
}

module.exports = { isRoot, requireRoot };
