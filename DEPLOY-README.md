#!/bin/bash
# Linux-monitor: Deploy modularizado
# Execute este script NO SERVIDOR após copiar o diretório modules/ para a pasta do projeto

cd /home/linux-monitor/Linux-monitor

# Verificar se modules/ existe
if [ ! -d modules ]; then
  echo "❌ Erro: diretório modules/ não encontrado!"
  echo "   Execute: scp -r modules/ 192.168.1.101:/home/linux-monitor/Linux-monitor/"
  exit 1
fi

# Backup do antigo
echo "📦 Fazendo backup da versão antiga..."
mkdir -p backup-$(date +%Y%m%d%H%M%S)
cp server.js ws-ssh.js ecosystem.config.js backup-$(date +%Y%m%d%H%M%S)/ 2>/dev/null || true
if [ -d modules ]; then
  cp -r modules backup-$(date +%Y%m%d%H%M%S)/
fi
echo "✅ Backup feito!"

# Copiar arquivos novos (já devem estar no servidor via scp)
cp server.js /tmp/deploy-linux-monitor/ 2>/dev/null
cp ws-ssh.js /tmp/deploy-linux-monitor/ 2>/dev/null
cp ecosystem.config.js /tmp/deploy-linux-monitor/ 2>/dev/null

# Se os arquivos foram copiados para /tmp/deploy-linux-monitor/, usá-los
if [ -f /tmp/deploy-linux-monitor/server.js ]; then
  echo "📋 Usando arquivos de /tmp/deploy-linux-monitor/"
  cp /tmp/deploy-linux-monitor/server.js .
  cp /tmp/deploy-linux-monitor/ws-ssh.js . 2>/dev/null || true
  cp /tmp/deploy-linux-monitor/ecosystem.config.js . 2>/dev/null || true
  cp /tmp/deploy-linux-monitor/modules/*.js modules/ 2>/dev/null
  rm -rf /tmp/deploy-linux-monitor
fi

# Verificar PM2
if ! command -v pm2 &> /dev/null; then
  echo "⚠️ PM2 não encontrado, instalando..."
  npm install -g pm2
fi

# Reiniciar
echo "🔄 Reiniciando servidor..."
cd /home/linux-monitor/Linux-monitor
pm2 restart linux-monitor 2>/dev/null || pm2 start ecosystem.config.js

echo ""
echo "✅ Deploy concluído com sucesso!"
echo "📊 Status PM2:"
pm2 status
echo ""
echo "🌐 Teste: curl http://localhost:3032/api/status"
