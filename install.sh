#!/usr/bin/env bash
# ==============================================================================
# Script de Instalação do Linux-monitor
# Compatível com qualquer distribuição Linux (Ubuntu, Debian, Fedora, Arch, etc.)
# Porta padrão: 3032
# ==============================================================================

set -e

INSTALL_DIR="${INSTALL_DIR:-$(cd "$(dirname "$0")" && pwd)}"
PORT="${PORT:-3032}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/linux-monitor}"

echo "=============================================================================="
echo "🐧 Instalando Linux-monitor em $INSTALL_DIR"
echo "=============================================================================="

if [ "$(id -u)" -ne 0 ]; then
    echo "❌ Execute com sudo: limpeza de disco, remoção de apps, cache do kernel, serviços,"
    echo "   backup em $BACKUP_DIR e montagem SMB exigem root."
    echo "   sudo ./install.sh"
    exit 1
fi

# 1. Node.js e npm
if ! command -v node > /dev/null 2>&1 || ! command -v npm > /dev/null 2>&1; then
    echo "⚠️ Node.js não encontrado. Instalando Node.js LTS..."
    if command -v apt-get > /dev/null 2>&1; then
        curl -fsSL https://deb.nodesource.com/setup_lts.x | bash -
        apt-get install -y nodejs
    elif command -v dnf > /dev/null 2>&1; then
        dnf install -y nodejs npm
    elif command -v pacman > /dev/null 2>&1; then
        pacman -S --noconfirm nodejs npm
    else
        echo "❌ Instale o Node.js v18+ manualmente e rode novamente."
        exit 1
    fi
fi

echo "✅ Node.js: $(node -v) | npm: $(npm -v)"

# 2. Dependências do projeto (lockfile preservado)
cd "$INSTALL_DIR"
if [ -f package-lock.json ]; then
    npm ci --omit=dev --no-audit --no-fund
else
    npm install --omit=dev --no-audit --no-fund
fi

# 3. Diretório de backup restrito e cifs-utils (montagem SMB)
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

if ! command -v mount.cifs > /dev/null 2>&1 && [ ! -x /sbin/mount.cifs ] && [ ! -x /usr/sbin/mount.cifs ]; then
    echo "📦 Instalando cifs-utils (necessário para compartilhamentos SMB)..."
    if command -v apt-get > /dev/null 2>&1; then
        apt-get install -y cifs-utils || true
    elif command -v dnf > /dev/null 2>&1; then
        dnf install -y cifs-utils || true
    elif command -v pacman > /dev/null 2>&1; then
        pacman -S --noconfirm cifs-utils || true
    fi
fi

# 4. Serviço systemd rodando como root (backup + mount SMB)
if command -v systemctl > /dev/null 2>&1; then
    echo "🚀 Configurando serviço systemd..."
    cat > /etc/systemd/system/linux-monitor.service <<EOF
[Unit]
Description=Linux-monitor
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=$INSTALL_DIR
ExecStart=$(command -v node) server.js
Environment=PORT=$PORT
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

    systemctl daemon-reload
    systemctl enable --now linux-monitor
    SERVICE_STATUS=$(systemctl is-active linux-monitor || true)
    echo "✅ Serviço: $SERVICE_STATUS (journalctl -u linux-monitor -f para logs)"
else
    echo "⚠️ systemd não encontrado. Inicie manualmente como root:"
    echo "   sudo PORT=$PORT node $INSTALL_DIR/server.js"
fi

LOCAL_IP=$(hostname -I 2>/dev/null | awk '{print $1}')
echo "=============================================================================="
echo "🎉 Instalação concluída!"
echo "📡 Painel: http://${LOCAL_IP:-localhost}:$PORT"
echo "🔓 Painel sem token por padrão: qualquer um que alcance a porta entra (inclusive para ações destrutivas)."
echo "🔒 Para exigir token: adicione Environment=PANEL_AUTH=on ao serviço e reinicie;"
echo "   o token é gerado em $INSTALL_DIR/.panel-token (sudo cat ...) ou vem de PANEL_TOKEN."
echo "💾 Backups em: $BACKUP_DIR (retenção padrão: 10 por destino)"
echo "=============================================================================="
