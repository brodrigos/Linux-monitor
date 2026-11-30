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
- **Status**: Online and stable
- **Uptime**: Check with `pm2 status linux-monitor`
- **Last verified**: All endpoints returning 200 OK
