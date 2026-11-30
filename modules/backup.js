const express = require('express');
const { exec, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const util = require('util');
const router = express.Router();

const execAsync = util.promisify(exec);
const BACKUP_DIR = '/var/backups/linux-monitor';
const SCHEDULE_FILE = path.join(__dirname, '..', 'backup-schedule.json');
const SMB_CONFIG_FILE = path.join(__dirname, '..', 'smb-config.json');

let backupRunning = false;
let activeBackup = null;

async function ensureBackupDir(targetDir) {
  const dir = targetDir || BACKUP_DIR;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function getBackupName() {
  const hostname = (() => {
    try { return require('child_process').execSync('hostname', { encoding: 'utf-8' }).trim(); }
    catch { return 'linux-monitor'; }
  })();
  const distro = (() => {
    try {
      const osRelease = fs.readFileSync('/etc/os-release', 'utf-8');
      const match = osRelease.match(/^PRETTY_NAME="(.+?)"$/m);
      return match ? match[1].split(' ')[0] : 'unknown';
    } catch { return 'unknown'; }
  })();
  const version = (() => {
    try {
      const osRelease = fs.readFileSync('/etc/os-release', 'utf-8');
      const match = osRelease.match(/^VERSION_ID="(.+?)"$/m);
      return match ? match[1] : 'unknown';
    } catch { return 'unknown'; }
  })();
  return { hostname, distro, version };
}

function loadSmbConfig() {
  try {
    if (!fs.existsSync(SMB_CONFIG_FILE)) {
      fs.writeFileSync(SMB_CONFIG_FILE, '[]', 'utf-8');
      return [];
    }
    const data = fs.readFileSync(SMB_CONFIG_FILE, 'utf-8');
    return JSON.parse(data);
  } catch { return []; }
}

function saveSmbConfig(sources) {
  fs.writeFileSync(SMB_CONFIG_FILE, JSON.stringify(sources, null, 2), 'utf-8');
  try { fs.chmodSync(SMB_CONFIG_FILE, 0o600); } catch {}
}

async function mountSmbShare(source) {
  const { id, server, share, username, password, mountPath, options = '' } = source;
  try {
    await execAsync(`mountpoint -q "${mountPath}" 2>/dev/null`);
    return { success: true, message: 'Já está montado' };
  } catch {}
  try { fs.mkdirSync(mountPath, { recursive: true }); }
  catch (err) { return { success: false, error: `Erro ao criar ponto de montagem: ${err.message}` }; }
  const credFile = `/etc/smb-credentials-${id}`;
  const credContent = `username=${username}\npassword=${password}`;
  fs.writeFileSync(credFile, credContent, 'utf-8');
  fs.chmodSync(credFile, 0o600);
  const mountCmd = `mount -t cifs "//${server}/${share}" "${mountPath}" -o credentials=${credFile},uid=$(id -u),gid=$(id -g),${options || 'file_mode=0644,dir_mode=0755'}`;
  try {
    await execAsync(mountCmd);
    return { success: true, message: 'Montado com sucesso' };
  } catch (err) {
    return { success: false, error: `Erro ao montar: ${err.message}` };
  }
}

async function unmountSmbShare(mountPath) {
  try {
    await execAsync(`umount "${mountPath}" 2>/dev/null`);
    const id = path.basename(mountPath).replace('smb-', '');
    const credFile = `/etc/smb-credentials-${id}`;
    try { fs.unlinkSync(credFile); } catch {}
    return { success: true, message: 'Desmontado com sucesso' };
  } catch (err) {
    return { success: false, error: `Erro ao desmontar: ${err.message}` };
  }
}

async function testSmbConnection(server, share, username, password) {
  try {
    const credFile = '/tmp/smb-test-credentials';
    fs.writeFileSync(credFile, `username=${username}\npassword=${password}`, 'utf-8');
    fs.chmodSync(credFile, 0o600);
    const cmd = `smbclient "//${server}/${share}" -U "${username}" -W . --password="${password}" -c "ls" 2>&1`;
    const { stdout, stderr } = await execAsync(cmd, { timeout: 10000 });
    try { fs.unlinkSync(credFile); } catch {}
    const hasError = stderr.includes('NT_STATUS') || stderr.includes('Connection refused') || stderr.includes('Connection timed out');
    return {
      success: !hasError,
      message: hasError ? stderr.split('\n')[0] : 'Conexão estabelecida com sucesso',
      output: stdout || stderr
    };
  } catch (err) {
    return { success: false, message: `Erro de conexão: ${err.message}` };
  }
}

router.get('/list', async (req, res) => {
  try {
    await ensureBackupDir();
    const backups = [];
    const files = fs.readdirSync(BACKUP_DIR);
    for (const file of files) {
      if (file.endsWith('.tar.gz')) {
        const stats = fs.statSync(path.join(BACKUP_DIR, file));
        backups.push({
          name: file,
          size: stats.size,
          sizeFormatted: formatSize(stats.size),
          created: new Date(stats.mtimeMs).toISOString()
        });
      }
    }
    res.json({ success: true, backups, total: backups.length });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.get('/destinations', async (req, res) => {
  try {
    const destinations = [];
    destinations.push({ id: 'default', path: BACKUP_DIR, label: 'Backup Local (/var/backups/linux-monitor)', available: true, type: 'local' });
    const nasPaths = ['/mnt/synology_backup', '/mnt/nas-test'];
    for (const nasPath of nasPaths) {
      try {
        const stats = fs.statSync(nasPath);
        if (stats.isDirectory()) {
          const df = await execAsync(`df "${nasPath}" 2>/dev/null`).catch(() => ({ stdout: '' }));
          const available = df.stdout && !df.stdout.includes('100%');
          destinations.push({ id: nasPath.replace(/\//g, '_'), path: nasPath, label: `NAS Local (${nasPath})`, available, type: 'local-nas' });
        }
      } catch {
        destinations.push({ id: nasPath.replace(/\//g, '_'), path: nasPath, label: `NAS Local (${nasPath}) - Não montado`, available: false, type: 'local-nas' });
      }
    }
    const smbSources = loadSmbConfig();
    for (const source of smbSources) {
      try {
        const isMounted = await execAsync(`mountpoint -q "${source.mountPath}" 2>/dev/null`).then(() => true).catch(() => false);
        const df = isMounted ? await execAsync(`df "${source.mountPath}" 2>/dev/null`).catch(() => ({ stdout: '' })) : { stdout: '' };
        const available = isMounted && df.stdout && !df.stdout.includes('100%');
        destinations.push({
          id: source.id, path: source.mountPath,
          label: `SMB: //${source.server}/${source.share} (${source.mountPath})`,
          available, type: 'smb', server: source.server, share: source.share
        });
      } catch {
        destinations.push({
          id: source.id, path: source.mountPath,
          label: `SMB: //${source.server}/${source.share} - Não montado`,
          available: false, type: 'smb', server: source.server, share: source.share
        });
      }
    }
    res.json({ success: true, destinations });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.get('/smb-sources', async (req, res) => {
  try {
    const sources = loadSmbConfig();
    const sourcesWithStatus = sources.map(source => {
      const isMounted = (() => {
        try { execSyncSafe(`mountpoint -q "${source.mountPath}" 2>/dev/null`); return true; }
        catch { return false; }
      })();
      return { ...source, isMounted, password: undefined };
    });
    res.json({ success: true, sources: sourcesWithStatus, total: sourcesWithStatus.length });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.post('/smb-sources', async (req, res) => {
  try {
    const { name, server, share, username, password, mountPath, options } = req.body;
    if (!name || !server || !share || !username || !password || !mountPath) {
      return res.status(400).json({ success: false, error: 'Todos os campos são obrigatórios: name, server, share, username, password, mountPath' });
    }
    if (!server.includes('.') && !server.includes(':')) {
      try { await execAsync(`ping -c 1 -W 2 "${server}"`); }
      catch { return res.status(400).json({ success: false, error: 'Servidor não acessível ou endereço inválido' }); }
    }
    const sources = loadSmbConfig();
    const id = Date.now().toString();
    const finalMountPath = mountPath || `/mnt/smb-${server.replace(/[^a-zA-Z0-9]/g, '_')}-${share.replace(/[^a-zA-Z0-9]/g, '_')}`;
    const source = {
      id, name, server, share, username, password,
      mountPath: finalMountPath, options: options || '',
      createdAt: new Date().toISOString(), lastTested: null, lastMounted: null
    };
    sources.push(source);
    saveSmbConfig(sources);
    const testResult = await testSmbConnection(server, share, username, password);
    source.lastTested = new Date().toISOString();
    source.testResult = testResult;
    if (testResult.success) {
      const mountResult = await mountSmbShare(source);
      source.lastMounted = new Date().toISOString();
      source.mountResult = mountResult;
    }
    saveSmbConfig(sources);
    res.json({
      success: true, source: { ...source, password: undefined },
      message: `Fonte SMB "${name}" adicionada`, testResult, mountResult: source.mountResult
    });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.delete('/smb-sources/:id', async (req, res) => {
  try {
    const sources = loadSmbConfig();
    const index = sources.findIndex(s => s.id === req.params.id);
    if (index === -1) return res.status(404).json({ success: false, error: 'Fonte SMB não encontrada' });
    const source = sources[index];
    try {
      await execAsync(`mountpoint -q "${source.mountPath}" 2>/dev/null`);
      await unmountSmbShare(source.mountPath);
    } catch {}
    sources.splice(index, 1);
    saveSmbConfig(sources);
    res.json({ success: true, message: `Fonte SMB "${source.name}" removida` });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});


router.post('/smb-test', async (req, res) => {
  try {
    const { server, share, username, password } = req.body;
    if (!server || !share || !username || !password) {
      return res.status(400).json({ success: false, error: 'server, share, username e password são obrigatórios' });
    }
    const result = await testSmbConnection(server, share, username, password);
    res.json({ success: true, result });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});
router.post('/smb-test/:id', async (req, res) => {
  try {
    const sources = loadSmbConfig();
    const source = sources.find(s => s.id === req.params.id);
    if (!source) return res.status(404).json({ success: false, error: 'Fonte SMB não encontrada' });
    const result = await testSmbConnection(source.server, source.share, source.username, source.password);
    source.lastTested = new Date().toISOString();
    source.testResult = result;
    saveSmbConfig(sources);
    res.json({ success: true, result });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.post('/smb-mount/:id', async (req, res) => {
  try {
    const sources = loadSmbConfig();
    const source = sources.find(s => s.id === req.params.id);
    if (!source) return res.status(404).json({ success: false, error: 'Fonte SMB não encontrada' });
    const isMounted = await execAsync(`mountpoint -q "${source.mountPath}" 2>/dev/null`).then(() => true).catch(() => false);
    if (isMounted) return res.json({ success: true, message: 'Já está montado', mounted: true });
    const result = await mountSmbShare(source);
    source.lastMounted = new Date().toISOString();
    source.mountResult = result;
    saveSmbConfig(sources);
    res.json({ success: result.success, message: result.message, mounted: result.success, error: result.success ? undefined : result.error });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.post('/smb-unmount/:id', async (req, res) => {
  try {
    const sources = loadSmbConfig();
    const source = sources.find(s => s.id === req.params.id);
    if (!source) return res.status(404).json({ success: false, error: 'Fonte SMB não encontrada' });
    const result = await unmountSmbShare(source.mountPath);
    saveSmbConfig(sources);
    res.json({ success: result.success, message: result.message, error: result.success ? undefined : result.error });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.get('/status', async (req, res) => {
  try {
    if (backupRunning && activeBackup) {
      const elapsed = Math.floor((Date.now() - activeBackup.startTime) / 1000);
      const fileSize = (() => { try { return fs.statSync(activeBackup.file).size; } catch { return 0; } })();
      const rate = elapsed > 0 ? (fileSize / elapsed) : 0;
      const totalSize = (() => {
        try {
          const etcSize = parseInt(execSyncSafe('du -sb /etc 2>/dev/null'), 10) || 0;
          const homeSize = parseInt(execSyncSafe('du -sb /home 2>/dev/null'), 10) || 0;
          return etcSize + homeSize;
        } catch { return 0; }
      })();
      const progress = totalSize > 0 ? Math.min((fileSize / totalSize) * 100, 99) : 0;
      res.json({
        success: true, running: true,
        activeBackup: { name: activeBackup.name, file: activeBackup.file, size: fileSize, sizeFormatted: formatSize(fileSize), progress: Math.round(progress), rate: formatSize(rate) + '/s', elapsed: formatDuration(elapsed), totalSize }
      });
    } else {
      try {
        const { stdout } = await execAsync('pgrep -f "tar czf" 2>/dev/null || true');
        const hasTar = stdout.trim().length > 0;
        res.json({ success: true, running: hasTar, activeBackup: null });
      } catch { res.json({ success: true, running: false, activeBackup: null }); }
    }
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.get('/status/:name', async (req, res) => {
  try {
    const filePath = path.join(BACKUP_DIR, req.params.name);
    const stats = fs.statSync(filePath);
    res.json({ success: true, exists: true, size: stats.size, sizeFormatted: formatSize(stats.size), created: new Date(stats.mtimeMs).toISOString() });
  } catch { res.json({ success: true, exists: false }); }
});

router.post('/start', async (req, res) => {
  try {
    if (backupRunning) return res.status(409).json({ success: false, error: 'Um backup já está em execução' });
        // Validate destination path to prevent path traversal
    const destPath = destination || BACKUP_DIR;
    const normalizedDest = path.normalize(destPath);
    if (!normalizedDest.startsWith(BACKUP_DIR) && !normalizedDest.startsWith('/mnt/')) {
      return res.status(400).json({ success: false, error: 'Destino inválido. Apenas caminhos dentro de /var/backups ou /mnt/ são permitidos.' });
    }
    const destination = normalizedDest;

    await ensureBackupDir(destination);
    const { hostname, distro, version } = getBackupName();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupFile = `${destination}/linux-monitor-${hostname}-${distro}-${version}-${timestamp}.tar.gz`;
    let cmd = `tar czf ${backupFile} `;
    const paths = ['/etc', '/home'];
    const validPaths = [];
    for (const p of paths) { if (fs.existsSync(p)) validPaths.push(p); }
    if (validPaths.length === 0) return res.status(500).json({ success: false, error: 'Nenhum caminho válido para backup (/etc e /home não existem)' });
    cmd += validPaths.join(' ');
    const tarProcess = spawn('sh', ['-c', cmd], { stdio: ['ignore', 'ignore', 'pipe'] });
    activeBackup = { pid: tarProcess.pid, file: backupFile, startTime: Date.now(), name: path.basename(backupFile) };
    backupRunning = true;
    tarProcess.on('close', (code) => {
      backupRunning = false;
      activeBackup = null;
      if (code === 0) console.log(`[backup] Backup concluído: ${backupFile}`);
      else {
        console.error(`[backup] Backup falhou com código ${code}: ${backupFile}`);
        try { fs.unlinkSync(backupFile); } catch {}
      }
    });
    tarProcess.on('error', (err) => {
      backupRunning = false;
      activeBackup = null;
      console.error(`[backup] Erro ao iniciar backup: ${err.message}`);
    });
    res.json({ success: true, message: `Backup iniciado: ${timestamp}`, file: backupFile, name: path.basename(backupFile) });
  } catch (err) { backupRunning = false; activeBackup = null; res.status(500).json({ success: false, error: err.message }); }
});

router.post('/cancel', async (req, res) => {
  try {
    if (!backupRunning || !activeBackup) return res.json({ success: true, message: 'Nenhum backup em execução' });
    try { await execAsync(`kill ${activeBackup.pid}`); } catch {}
    try {
      const { stdout } = await execAsync('pgrep -f "tar czf" 2>/dev/null || true');
      const pids = stdout.trim().split('\n').filter(Boolean);
      for (const pid of pids) { try { await execAsync(`kill ${pid}`); } catch {} }
    } catch {}
    if (activeBackup.file && fs.existsSync(activeBackup.file)) { try { fs.unlinkSync(activeBackup.file); } catch {} }
    backupRunning = false;
    activeBackup = null;
    res.json({ success: true, message: 'Backup cancelado e arquivo parcial removido' });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.get('/download/:name', async (req, res) => {
  try {
    const filePath = path.join(BACKUP_DIR, req.params.name);
    const safePath = path.normalize(filePath);
    if (!safePath.startsWith(BACKUP_DIR)) return res.status(400).json({ error: 'Path inválido' });
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Backup não encontrado' });
    res.download(filePath, req.params.name);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.delete('/delete', async (req, res) => {
  try {
    const fileName = req.query.file;
    if (!fileName) return res.status(400).json({ error: 'Parâmetro "file" é obrigatório' });
    const filePath = path.join(BACKUP_DIR, fileName);
    const safePath = path.normalize(filePath);
    if (!safePath.startsWith(BACKUP_DIR)) return res.status(400).json({ error: 'Path inválido' });
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Backup não encontrado' });
    fs.unlinkSync(filePath);
    res.json({ success: true, message: 'Backup removido' });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.get('/schedule', async (req, res) => {
  try {
    const schedules = loadSchedules();
    res.json({ success: true, schedules, total: schedules.length });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.post('/schedule', async (req, res) => {
  try {
    const { name, cronExpression, enabled = true } = req.body;
    if (!name || !cronExpression) return res.status(400).json({ success: false, error: 'Nome e expressão cron são obrigatórios' });
    const schedules = loadSchedules();
    const id = Date.now().toString();
    const schedule = { id, name, cronExpression, enabled, createdAt: new Date().toISOString(), lastRun: null };
    schedules.push(schedule);
    saveSchedules(schedules);
    res.json({ success: true, schedule, message: `Agendamento "${name}" criado` });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.post('/schedule/:id/toggle', async (req, res) => {
  try {
    const schedules = loadSchedules();
    const schedule = schedules.find(s => s.id === req.params.id);
    if (!schedule) return res.status(404).json({ success: false, error: 'Agendamento não encontrado' });
    schedule.enabled = !schedule.enabled;
    saveSchedules(schedules);
    res.json({
      success: true,
      schedule: { id: schedule.id, name: schedule.name, cronExpression: schedule.cronExpression, enabled: schedule.enabled },
      message: schedule.enabled ? 'Agendamento ativado' : 'Agendamento pausado'
    });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

router.delete('/schedule/:id', async (req, res) => {
  try {
    const schedules = loadSchedules();
    const index = schedules.findIndex(s => s.id === req.params.id);
    if (index === -1) return res.status(404).json({ success: false, error: 'Agendamento não encontrado' });
    const removed = schedules.splice(index, 1)[0];
    saveSchedules(schedules);
    res.json({ success: true, message: `Agendamento "${removed.name}" removido` });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});

function loadSchedules() {
  try {
    if (!fs.existsSync(SCHEDULE_FILE)) { fs.writeFileSync(SCHEDULE_FILE, '[]', 'utf-8'); return []; }
    const data = fs.readFileSync(SCHEDULE_FILE, 'utf-8');
    return JSON.parse(data);
  } catch { return []; }
}

function saveSchedules(schedules) { fs.writeFileSync(SCHEDULE_FILE, JSON.stringify(schedules, null, 2), 'utf-8'); }

function formatSize(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function formatDuration(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function execSyncSafe(cmd) {
  try { return execSync(cmd, { encoding: 'utf-8', timeout: 5000 }).trim(); }
  catch { return '0'; }
}

module.exports = {
  register(app) { app.use('/api/backup', router); },
  router
};


