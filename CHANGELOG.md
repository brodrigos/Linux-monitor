# Changelog

All notable changes to this project will be documented in this file.

## [v1.4.0] - 2024-01-XX

### Added
- Sistema de plugins com registro automático
  - PluginManager auto-discover em modules/*
  - Rotas GET /api/plugins, GET /api/plugins/:name, GET /api/plugins/:name/routes
  - Plugins se registram sozinhos com { register, router } export
- Módulos migrados para sistema de plugins
  - modules/status.js: GET /api/status, GET /api/stream
  - modules/system.js: GET /api/services, POST /api/service/action, GET /api/processes, POST /api/process/action
  - modules/memory.js: GET /api/memory, POST /api/memory/clear-cache
  - modules/disk.js: GET /api/dir-scan, GET /api/disk-suggestions, POST /api/disk-cleanup
  - modules/apps.js: GET /api/apps, POST /api/apps/remove
  - modules/backup.js: GET/POST /api/backup/* (list, start, status, cancel, download, delete, schedule)
  - modules/remote-access.js: GET /api/ssh

### Changed
- server.js reduzido para ~40L coordenador
- Módulos agora exportam { register, router }

### Removed
- Métodos depreciados si.cpuLoad() e si.cpuTemperature() removidos
- Monolito único removido

### Fixed
- Correção de cpuLoad com systeminformation v5.33.23
