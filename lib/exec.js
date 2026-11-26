const { exec } = require('child_process');
const util = require('util');

const execPromise = util.promisify(exec);

/**
 * Wrapper para execução de comandos shell com suporte a sudo
 * @param {string} cmd - Comando a executar
 * @param {object} options - Opções
 * @param {string} options.sudoPassword - Senha sudo (se null, tenta sem sudo)
 * @param {number} options.timeout - Timeout em ms (padrão: 30000)
 * @returns {Promise<{stdout: string, stderr: string, code: number|null}>}
 */
async function execCmd(cmd, options = {}) {
  const { sudoPassword = null, timeout = 30000 } = options;

  // Se precisa de sudo e tem senha, adiciona sudo -S
  let commandToRun = cmd;
  if (sudoPassword) {
    // Escapa aspas simples para evitar quebra no sudo
    const escapedCmd = cmd.replace(/'/g, "'\\''");
    commandToRun = `echo '${sudoPassword}' | sudo -S sh -c '${escapedCmd}'`;
  }

  return new Promise((resolve) => {
    const proc = exec(commandToRun, { timeout }, (err, stdout, stderr) => {
      resolve({
        stdout: stdout || '',
        stderr: stderr || '',
        code: err ? err.code : 0
      });
    });

    // Se tem senha sudo, envia pela stdin
    if (sudoPassword && proc.stdin && !proc.stdin.destroyed) {
      // O sudo -S já foi tratado acima, mas podemos enviar a senha diretamente
      if (cmd.startsWith('sudo') && sudoPassword) {
        proc.stdin.end(sudoPassword + '\n');
      }
    }
  });
}

/**
 * Executa comando sem sudo
 */
async function execSyncCmd(cmd, options = {}) {
  return execCmd(cmd, { ...options, sudoPassword: null });
}

module.exports = {
  execCmd,
  execSyncCmd
};
