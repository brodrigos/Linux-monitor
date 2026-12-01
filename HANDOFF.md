# Handoff - Linux Monitor Project

## Project Overview
- **Project**: Linux Monitor - Sistema de monitoramento de servidor Linux
- **Server**: `192.168.1.101:3032`
- **User**: `rodrigo` / `ro2601bs`
- **Path**: `/home/rodrigo/Linux-monitor`
- **PM2 App**: `linux-monitor`
- **GitHub**: `https://github.com/brodrigos/Linux-monitor.git`

## Architecture
- **Framework**: Express.js + Socket.IO
- **Plugin System**: Modular com `modules/` directory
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
| `status.js` | `/api/status/`, `/api/status/stream` | System metrics (CPU/RAM/Disk) via `systeminformation` + SSE streaming |
| `disk.js` | `/api/disk/dir-scan`, `/api/disk/disk-suggestions`, `/api/disk/disk-cleanup` | Directory scanning, cleanup suggestions |
| `memory.js` | `/api/memory/`, `/api/memory/clear-cache` | Memory stats + kernel cache clearing |
| `apps.js` | `/api/apps/`, `/api/apps/remove` | Snap package list + removal |
| `system.js` | `/api/system/services`, `/api/system/service/action`, `/api/system/processes`, `/api/system/process/action` | Systemd services + process management |
| `backup.js` | `/api/backup/list`, `/api/backup/destinations`, `/api/backup/status`, `/api/backup/start`, `/api/backup/cancel`, `/api/backup/download/:name`, `/api/backup/delete`, `/api/backup/schedule` | Backup management with schedule support |
| `remote-access.js` | `/api/ssh` | SSH WebSocket placeholder |
| `plugin-manager.js` | `/api/plugins`, `/api/plugins/:name` | Auto-discovery and registration of modules |

## Key Files
- `server.js` - Main entry point (Express + Socket.IO + PluginManager)
- `modules/plugin-manager.js` - Plugin auto-discovery system
- `ecosystem.config.js` - PM2 configuration
- `install.sh` - Automated installation script
- `DEPLOY-README.md` - Deployment documentation
- `backup-schedule.json` - Backup schedule configuration
- `public/app.js` - Frontend application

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
- `/api/system/services` can be slow with many services (uses `execSync` per service)
- `/api/status/stream` is SSE - connections stay open
- `socket.io` must be installed manually if `node_modules` is cleaned

## Maintenance
- Check PM2 logs: `pm2 logs linux-monitor --lines 20`
- Check backup schedule: `cat backup-schedule.json`
- Restart server: `pm2 restart linux-monitor`
- Full restart: `pm2 stop linux-monitor && pm2 delete linux-monitor && pm2 start server.js --name linux-monitor`

## Server Status
- **Status**: ✅ Online and stable (restarted Dec 1, 2025)
- **PM2 PID**: 1832638 | **Uptime**: Fresh restart (0 ↺)
- **Last verified**: All endpoints returning 200 OK
- **Access**: SSH `rodrigo@192.168.1.101` (senha: `ro2601bs`) — use `plink` ou `sshpass`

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
plink -ssh -pw "ro2601bs" -batch rodrigo@192.168.1.101 "pm2 status linux-monitor"

# Via sshpass (Windows version)
"C:\Users\rodsi\AppData\Local\Microsoft\WinGet\Packages\xhcoding.sshpass-win32_Microsoft.Winget.Source_8wekyb3d8bbwe\sshpass.exe" -p "ro2601bs" -k ssh -o StrictHostKeyChecking=no rodrigo@192.168.1.101 "pm2 status linux-monitor"
```
