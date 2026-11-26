const path = require('path');

/**
 * Sanitiza hostname para evitar injeção em comandos shell
 */
function sanitizeHostname(name) {
  if (!name || typeof name !== 'string') return 'linux-monitor';
  return name.replace(/[^\w\-.]/g, '').substring(0, 64) || 'linux-monitor';
}

/**
 * Lista de pacotes críticos que não devem ser removidos
 */
const criticalPkgs = [
  'systemd', 'snapd', 'bash', 'core', 'libc6',
  'linux-base', 'ubuntu-keyring', 'linux-monitor',
  'linux-modules', 'linux-image', 'linux-headers',
  'udev', 'dbus', 'systemd-sysv', 'init',
  'shim', 'grub', 'plymouth'
];

/**
 * Analisa expressões cron simples: "minute hour dayOfWeek"
 */
function parseCronSimple(expr) {
  const parts = (expr || '').trim().split(/\s+/);
  const minute = parts[1] ? parts[1].split(',').map(n => parseInt(n, 10)) : [0];
  const hour = parts[2] ? parts[2].split(',').map(n => parseInt(n, 10)) : [0];
  const dayOfWeek = parts[3] ? parts[3].split(',').map(n => parseInt(n, 10)) : [0];
  return { minute, hour, dayOfWeek };
}

/**
 * Verifica se uma schedule deve rodar no minuto atual
 */
function shouldRunSchedule(cronExpr, now = new Date()) {
  const { minute, hour, dayOfWeek } = parseCronSimple(cronExpr);
  const currentMinute = now.getMinutes();
  const currentHour = now.getHours();
  const currentDay = now.getDay();
  return (
    minute.includes(currentMinute) &&
    hour.includes(currentHour) &&
    dayOfWeek.includes(currentDay)
  );
}

/**
 * Sanitiza nome de arquivo para backup
 */
function sanitizeFileName(name) {
  if (!name || typeof name !== 'string') return 'backup';
  return name.replace(/[\\/:*?"<>|]/g, '_').substring(0, 100);
}

module.exports = {
  sanitizeHostname,
  criticalPkgs,
  parseCronSimple,
  shouldRunSchedule,
  sanitizeFileName
};
