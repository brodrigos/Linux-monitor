const { execFile } = require('child_process');
const { promisify } = require('util');

const run = promisify(execFile);

const DEFAULT_OPTIONS = { timeout: 10000, maxBuffer: 4 * 1024 * 1024 };
const NO_SYSTEMD = /System has not been booted|Failed to connect to bus|not been booted|ENOENT|No such file or directory/i;

/**
 * Executa systemctl sem shell. `args` é sempre uma lista.
 */
function systemctl(args, options = {}) {
  return run('systemctl', args, { ...DEFAULT_OPTIONS, ...options });
}

function isUnavailable(error) {
  if (!error) return false;
  return NO_SYSTEMD.test(`${error.stderr || ''} ${error.message || ''}`);
}

/**
 * Nomes de unit presentes em `systemctl list-unit-files`.
 */
function parseUnitFiles(output, type = 'service') {
  const names = new Set();
  String(output || '').split('\n').forEach(line => {
    const name = line.trim().split(/\s+/)[0];
    if (name && name.endsWith(`.${type}`)) names.add(name);
  });
  return names;
}

/**
 * Units instaladas no sistema (arquivos de unit presentes).
 * `is-active` responde "inactive" para unit inexistente, então a existência
 * precisa vir de `list-unit-files`. Retorna null quando não há systemd.
 */
async function installedUnits(type = 'service', execute = systemctl) {
  try {
    const { stdout } = await execute(['list-unit-files', `--type=${type}`, '--no-pager', '--no-legend']);
    return parseUnitFiles(stdout, type);
  } catch (err) {
    if (isUnavailable(err)) return null;
    // systemd antigo pode não aceitar alguma flag, mas ainda lista as units.
    return err.stdout ? parseUnitFiles(err.stdout, type) : new Set();
  }
}

/**
 * Retorna "active", "inactive", "failed", "unknown"...
 */
async function unitState(unit) {
  try {
    const { stdout } = await systemctl(['is-active', unit], { timeout: 4000 });
    return stdout.trim() || 'unknown';
  } catch (err) {
    return String(err.stdout || '').trim() || 'unknown';
  }
}

module.exports = { systemctl, isUnavailable, unitState, installedUnits, parseUnitFiles };
