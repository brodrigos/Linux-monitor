# Handoff - Linux Monitor Project

## Project Overview
- **Project**: Linux Monitor - Sistema de monitoramento de servidor Linux
- **Server**: `192.168.1.101:3032`
- **User**: `rodrigo` (acesso por chave SSH; nenhuma senha fica no repositório)
- **Path**: `/home/rodrigo/Linux-monitor`
- **PM2 App**: `linux-monitor`
- **GitHub**: `https://github.com/brodrigos/Linux-monitor.git`

## Architecture
- **Framework**: Express.js (HTTP + SSE, sem Socket.IO)
- **Módulos**: `modules/` registrados explicitamente em `server.js`
- **Module Pattern**: `{ register, router }` export
- **Real-time**: Server-Sent Events (SSE) for live metrics
- **Process Manager**: PM2

## Module Structure
All modules in `modules/` follow this pattern:
```javascript
module.exports = {
  register(app) {
    app.use('/api/<module-name>', router);
  },
  router
};
```

### Active Modules
| Module | Routes | Description |
|--------|--------|-------------|
| `status.js` | `/api/status`, `/api/status/stream` | System metrics (CPU/RAM/Disk) via `systeminformation` + SSE streaming |
| `disk.js` | `/api/disk/scan`, `/api/disk/suggestions`, `/api/disk/cleanup` | Directory scanning e limpeza segura cross-distro (APT/DNF/Zypper/Pacman/APK) |
| `memory.js` | `/api/memory`, `/api/memory/clear-cache` | Memory stats + kernel cache clearing |
| `apps.js` | `/api/apps`, `/api/apps/remove` | Lista/remoção de pacotes pela distro (snap, dpkg/apt, rpm/dnf/zypper, pacman, apk) |
| `system.js` | `/api/services`, `/api/service/action`, `/api/processes`, `/api/process/action` | Systemd services + process management |
| `backup.js` | `/api/backup/*` | Backup, agendamentos e shares SMB |
| `remote-access.js` | `/api/remote-access/status`, `/api/remote-access/:service/action` | Status/controle de SSH, XRDP, VNC e noVNC |
| `systemctl.js` | — | Helper compartilhado de `systemctl` (fallback para systemd antigo) |

## Key Files
- `server.js` - Main entry point (Express + registro explícito dos módulos)
- `modules/systemctl.js` - Execução de `systemctl` compartilhada
- `modules/privileges.js` - `isRoot()` e `requireRoot()` (403 com instrução nas ações privilegiadas)
- `ecosystem.config.js` - PM2 configuration
- `install.sh` - Automated installation script
- `DEPLOY-README.md` - Deployment documentation
- `backup-schedule.json` - Backup schedule configuration
- `public/app.js` - Núcleo do frontend (auth, dashboard, tarefas, disco, apps, acesso remoto)
- `public/backup.js` - Módulo de backup do frontend (usa os helpers de `window.LM`)
- `public/theme.js` - Personalização do painel (cor de destaque e fundo do desktop)
- `public/backgrounds/` - Papéis de parede usados como presets de fundo
- `public/distros/` - Ícones das distribuições (simple-icons, CC0) usados no logo e no favicon

## Recent Fixes (Latest Commits)
1. **`f506026`** - Fixed missing `res.json()` in system services endpoint
2. **`9a31786`** - Corrected router paths to be relative (app.use already prefixes)
3. **`af6b478`** - Removed circular plugin-manager dependency from all modules
4. **`85ab4d8`** - Repository cleanup: added .gitignore, fixed server.js, updated backup.js, removed node_modules from tracking
5. **`1006618`** - Removed redundant deploy scripts and legacy files

## Deployment
- **Method**: Git push + manual PM2 restart on server
- **No more deploy scripts** - Use `git push origin master` + `pm2 restart linux-monitor`
- **Dependencies**: `npm install` required after git pull

## Known Issues
- A lista de serviços depende de systemd; em containers aparece "systemd indisponível".
- Controle de VNC/noVNC exige units systemd próprias (`x11vnc`, `websockify`).
- Montagem SMB requer root e `cifs-utils`.
- Sem root (fora do serviço systemd), limpeza de disco/cache, remoção de apps, serviços e backup/SMB respondem 403 e o painel mostra um aviso; instale com `sudo ./install.sh` ou rode com `sudo`.
- `/api/status/stream` é SSE; conexões permanecem abertas por aba.

## Maintenance
- Check PM2 logs: `pm2 logs linux-monitor --lines 20`
- Check backup schedule: `cat backup-schedule.json`
- Restart server: `pm2 restart linux-monitor`
- Full restart: `pm2 stop linux-monitor && pm2 delete linux-monitor && pm2 start server.js --name linux-monitor`

## Server Status
- **Status**: ✅ Online and stable (restarted Dec 1, 2025)
- **PM2 PID**: 1832638 | **Uptime**: Fresh restart (0 ↺)
- **Last verified**: All endpoints returning 200 OK
- **Access**: SSH `rodrigo@192.168.1.101` com chave (a senha não fica no repositório) — use `plink` ou `sshpass`

## Pi Harness (Dec 1, 2025)
- **Installed**: `@earendil-works/pi-coding-agent@1.7.0` globally on server
- **Node**: v22.23.5 via nvm (upgraded from v18)
- **Providers configured**:
  - `llamaswap` → http://192.168.1.114:8080/v1 (Qwen3-Coder, Gemma 4, Ornith, Qwen 3.6)
  - `googlegemini` → https://generativelanguage.googleapis.com/v1beta (Gemini 3.5 Flash-Lite, 3.8 Flash)
  - `groqapi` → https://api.groq.com/openai/v1 (Qwen 3.8-27B)
- **Config files**:
  - `~/.pi/agent/auth.json` — API keys for all providers
  - `~/.pi/agent/models.json` — Provider endpoints and model list
  - `~/.pi/agent/.env` — Backup environment variables
- **MemOS**: Connected to http://192.168.1.130:8088 (2296 memories)
- **MemOS script**: `/home/rodrigo/.dsh/memos/memos.mjs` (Node 22 required)
- **AGENTS.md**: Copied to `/home/rodrigo/AGENTS.md`
- **Tested**: All 3 providers responding correctly

### Recent Fix (Dec 1, 2025)
- **Server was DOWN** — `linux-monitor` PM2 app was in `errored` state (63 restarts)
- **Root cause**: Corrupted `node_modules/ws/` — missing `index.js` file
- **Resolution**: `rm -rf node_modules/ws && npm install ws@8.18.0`, then full PM2 restart (`stop + delete + start`)
- **SSH access issue**: `sshpass` from Git Bash was failing — use `plink.exe` from PuTTY for SSH commands

### Encoding Fix (Dec 1, 2025)
- **Problem**: All emojis and Portuguese accents were corrupted (e.g., `📋` → `ðŸ"‹`, `Automáticos` → `AutomÃ¡ticos`)
- **Root cause**: Commit `1548512` corrupted UTF-8 encoding (emojis saved as Latin-1/ISO-8859-1)
- **Resolution**: Restored files from previous commit (`1548512^`), converted CRLF→LF line endings
- **Files fixed**: `public/index.html`, `public/app.js`, `modules/backup.js`
- **Commit**: `3bd85d6` — pushed to GitHub

### SSH Access Commands
```bash
# Via plink (PuTTY) — RECOMMENDED
plink -ssh -pw "<SENHA>" -batch rodrigo@192.168.1.101 "pm2 status linux-monitor"

# Via sshpass (Windows version)
"C:\Users\rodsi\AppData\Local\Microsoft\WinGet\Packages\xhcoding.sshpass-win32_Microsoft.Winget.Source_8wekyb3d8bbwe\sshpass.exe" -p "<SENHA>" -k ssh -o StrictHostKeyChecking=no rodrigo@192.168.1.101 "pm2 status linux-monitor"
```

## Rodada de 2 dez 2025 — Interface compacta e revisão dos módulos
- **Desktop**: ícones de 96px em grade fixa de 3 colunas (2 abaixo de 380px de largura), com o nome abaixo do ícone; cards grandes removidos e descrição movida para o `title` (tooltip).
- **Frontend**: `public/app.js` (núcleo: auth, dashboard, tarefas, disco, apps, acesso remoto) + `public/backup.js`; helpers em `window.LM`, um único `setInterval` de 3 s no backup e login sem recarga redundante de destinos/agendamentos.
- **Backend**: `modules/plugin-manager.js` removido (registro explícito em `server.js`); novo `modules/systemctl.js` com fallback para systemd antigo; acesso remoto usa `list-unit-files` (`installedUnits`) e `hasUnit()` para casar `xrdp` com `xrdp.service`.
- **Disco**: mede até 2.000 itens, exibe os 300 maiores com aviso de truncamento, bloqueia `/proc`, `/sys`, `/dev` e subcaminhos; limpeza responde `partial` + `results`.
- **Testes**: `npm test` = 17/17 (`node --test`).
- **Limitações do ambiente de teste (sandbox)**: sem systemd/snap, então as listas reais de serviços/apps e as ações XRDP/VNC só foram cobertas com saída simulada; limpeza destrutiva e montagem SMB real não foram executadas.

## Rodada de 2 dez 2025 — Personalização (temas, fundos animados e upload)
- **Desktop**: removida a saudação ("Área de trabalho do sistema" + subtítulo) acima dos ícones; a grade de 3 colunas começa direto abaixo da barra superior.
- **Tema**: novo `public/theme.js` troca `--accent-cyan` e o novo `--accent-rgb` no `:root`, então a cor de destaque vale em todos os módulos (títulos, abas, botões, barras, foco dos ícones) e é aplicada antes do login, sem piscar o fundo.
- **Fundos**: camada fixa `#desktop-backdrop` dentro de `#desktop-view` — aparece só na tela principal, pois o `display: none` do módulo esconde o fundo. `bg-aurora` é o padrão (duas camadas de gradientes desfocados animadas) e `bg-fluxo` é a variante com gradiente em deslocamento; `prefers-reduced-motion` desliga as animações.
- **Presets de imagem**: `public/backgrounds/montanhas.jpg`, `abstrato.jpg` e `cidade.jpg` (gerados para o projeto, ~32–48 KB) aplicados via `has-image` + `background-image`, com véu escuro (`backdrop-scrim`) para manter a leitura dos rótulos.
- **Upload**: imagem de até 8 MB (JPG/PNG/WebP) é lida com `FileReader`, redesenhada em canvas com largura máxima de 1600 px e convertida em JPEG; se o `localStorage` estourar, tenta 1280 px e 1024 px antes de avisar, revertendo o tema anterior.
- **Interface**: botão "🎨 Personalizar" na barra superior abre o modal com 6 swatches, 5 cartões de fundo (2 animados + 3 imagens), cartão "Sua imagem" quando houver upload e "Restaurar padrão". Estado em `localStorage['linux-monitor-theme']` (`{ accent, background, customImage }`).
- **Testes**: `npm test` = 17/17; conferido no navegador em 1440×900 e 420×820 (sem overflow no modal), com troca de cor refletida no módulo Hardware e fundo ausente nos módulos.
- **Limitações**: o upload e os presets foram exercitados apenas no Chromium do preview; Safari/Firefox e arquivos acima de 8 MB não foram testados.

## Rodada de 2 dez 2025 — Ícone da distro e token opcional
- **Ícone da distro**: `modules/status.js` lê `/etc/os-release` (com cache), resolve aliases de derivados (`ID`, `ID_LIKE` e nome) e envia `os.distroId` + `os.distroIcon`; o frontend aplica `distros/<chave>.svg` no logo e no favicon. Os 25 SVGs oficiais do simple-icons (CC0) ficam em `public/distros/` com a cor da marca.
- **Sem token por padrão**: sem `PANEL_AUTH` e sem `PANEL_TOKEN`, o painel abre direto, a API responde sem `Authorization`, `GET /api/auth/verify` responde `authDisabled: true` e nenhum `.panel-token` é criado. Isso libera também as ações destrutivas (processos, disco, apps, backup e SMB): usar com `HOST=127.0.0.1` ou firewall e nunca expor na internet.
- **Habilitar token depois**: `PANEL_AUTH=on` (gera `.panel-token` na primeira execução) ou apenas definir `PANEL_TOKEN`, que liga a autenticação sozinho. `PANEL_AUTH=off` desliga de novo, mesmo com `PANEL_TOKEN` definido.
- **Barra superior**: removida a linha "Desktop principal" e as referências a `desktop-status-text` no `app.js`.
- **Testes**: `npm test` = 30/30; `test/distro.test.js` valida ID, `ID_LIKE`, nome, aliases (`arch`, `pop`, `centos-stream`, `rhel`, `raspbian`…) e a existência dos 25 SVGs; `test/auth-default.test.js` sobe o servidor sem `PANEL_AUTH`/`PANEL_TOKEN` e valida `authDisabled`, API aberta e ausência de `.panel-token`; `test/auth-off.test.js` cobre o desligamento explícito e `test/backup.test.js`/`test/modules.test.js` cobrem `PANEL_TOKEN` sozinho ligando o token (401 sem header). Verificado também com servidor real: com token, 401 sem header e 200 com `Bearer`; sem token, 200 em `/api/status` e `/api/backup/status` e sem tela de login no navegador; ícone do Ubuntu carregado em 28×28 no logo e como favicon.
- **Limitações**: o ícone foi conferido apenas no Ubuntu do preview; as outras distros foram validadas pelo mapa de IDs e pelos arquivos, não em máquinas reais.

## Rodada de 3 dez 2025 — Root obrigatório e limpeza cross-distro
- **Root**: novo `modules/privileges.js` com `isRoot()`/`requireRoot()`; limpar disco/cache, remover apps e agir em serviços respondem 403 com instrução quando o painel roda sem root (validam a entrada antes, então alvo/sinal inválido continua 400). Processos do próprio usuário são encerrados sem root. `/api/status.os.root` alimenta um aviso vermelho no topo do painel e o servidor loga o aviso no boot. O `install.sh` já recusa sem `sudo` e cria o serviço com `User=root`.
- **Disco cross-distro**: o cache de pacotes vem do gerenciador detectado no `PATH` — APT (`/var/cache/apt`, `apt-get clean`), DNF (`/var/cache/dnf`, `dnf clean all`), Zypper (`/var/cache/zypp`, `zypper clean --all`), Pacman (`/var/cache/pacman/pkg`, `pacman -Sc --noconfirm`) ou APK (`/var/cache/apk`, `apk cache clean`); a sugestão mostra só o gerenciador presente e a limpeza usa o mesmo alvo.
- **Testes**: `npm test` = 36/36; `test/disk-distro.test.js` cobre detecção prioridade/ausência e comandos de cada gerenciador; `test/modules.test.js` valida `os.root` e o 403 das ações privilegiadas (pulado automaticamente se a suíte rodar como root).
- **Limitações**: o sandbox é non-root, então a limpeza real como root e a montagem SMB não foram executadas; a detecção cross-distro foi validada com verificador injetado, não em máquinas Fedora/openSUSE/Arch reais.

## Rodada de 3 dez 2025 — Apps cross-distro e processos sem root
- **Apps cross-distro**: `modules/apps.js` detecta snap, dpkg/apt (Debian/Ubuntu), rpm com dnf/zypper/rpm (Fedora, RHEL, openSUSE), pacman (Arch) e apk (Alpine) em vez de exigir snap; a lista agrega o que cada gerenciador presente responde e a remoção usa `{ name, manager }`, com `apt-get remove -y`, `dnf remove -y`, `zypper --non-interactive remove -y`, `pacman -Rns`, `apk del` ou `rpm -e`.
- **Interface**: a tabela de Aplicativos mostra a coluna "Origem" (editor do snap ou gerenciador) e o botão Remover envia o `manager` do pacote.
- **Processos sem root**: `POST /api/process/action` não exige mais root — o `kill` roda com a identidade do painel, então encerrar um processo do próprio usuário funciona; PID 1 e o painel continuam protegidos.
- **Pacotes essenciais**: `isProtected()` recusa systemd, glibc/libc, sudo/doas, o próprio snap (`snapd`/`core`), o bootloader (`grub`, `grub2`, `grub-*`, `grub2-*`, `shim`/`shim-signed`) e o kernel (`linux`, `linux-image-*`, `linux-lts`, `linux-edge`/`linux-virt`, `kernel-*`) com 400 antes do root; a tabela mostra "Essencial" no lugar do botão Remover.
- **Testes**: novo `test/apps-distro.test.js` cobre detecção, parsers de snap/dpkg/rpm/pacman/apk e a lista de protegidos; `test/modules.test.js` encerra um processo `sleep` real do usuário e recusa nome/gerenciador inválido e pacote essencial.
- **Limitações**: a remoção real de pacotes como root não foi executada no sandbox non-root; os comandos dnf/zypper/pacman/apk foram validados pelos parsers e pela montagem do comando, não em máquinas reais.
