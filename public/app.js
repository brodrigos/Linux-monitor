document.addEventListener('DOMContentLoaded', () => {
  // Desktop navigation / Module windows
  window.showDesktop = function() {
    document.querySelectorAll('.view-section').forEach(el => el.classList.remove('active'));
    document.getElementById('desktop-view').classList.add('active');
    document.getElementById('desktop-status-text').textContent = 'Desktop Principal';
  };

  window.openModule = function(moduleId) {
    document.querySelectorAll('.view-section').forEach(el => el.classList.remove('active'));
    const target = document.getElementById(moduleId);
    if (target) {
      target.classList.add('active');
      const titles = {
        'hardware-module': 'MÃ³dulo: Hardware & Sistema',
        'tasks-module': 'MÃ³dulo: Gerenciador de Tarefas',
        'apps-module': 'MÃ³dulo: Aplicativos Instalados',
        'backup-module': 'MÃ³dulo: Backup & NAS'
      };
      document.getElementById('desktop-status-text').textContent = titles[moduleId] || 'MÃ³dulo Ativo';

      // Load specific data on module open
      if (moduleId === 'tasks-module') {
        loadServices();
        loadProcesses();
      } else if (moduleId === 'apps-module') {
        loadApps();
      } else if (moduleId === 'backup-module') {
        loadBackupList();
        loadDestinations();
      } else if (moduleId === 'remote-access-module') {
        loadRemoteAccessStatus();
      }
    }
  };

  // Formatting helpers
  function formatBytes(bytes, decimals = 2) {
    if (!bytes || bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB', 'PB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
  }

  function formatUptime(seconds) {
    if (!seconds) return 'N/A';
    const days = Math.floor(seconds / (3600 * 24));
    const hours = Math.floor((seconds % (3600 * 24)) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    let res = '';
    if (days > 0) res += `${days}d `;
    if (hours > 0 || days > 0) res += `${hours}h `;
    res += `${minutes}m`;
    return res;
  }

  // Update UI with metrics data
  function updateDashboard(data) {
    if (!data) return;

    // Header badges
    document.getElementById('hostname-val').textContent = data.os.hostname || 'Linux Server';
    document.getElementById('os-val').textContent = `${data.os.distro} ${data.os.release}`;
    document.getElementById('uptime-val').textContent = formatUptime(data.os.uptime);

    // CPU Card
    document.getElementById('cpu-brand').textContent = `${data.cpu.manufacturer} ${data.cpu.brand}`;
    document.getElementById('cpu-load-val').textContent = `${data.cpu.load}%`;
    document.getElementById('cpu-load-bar').style.width = `${data.cpu.load}%`;
    
    const tempVal = data.cpu.temperature ? `${data.cpu.temperature}Â°C` : 'N/A';
    document.getElementById('cpu-temp').textContent = tempVal;
    document.getElementById('cpu-cores').textContent = `${data.cpu.physicalCores} Cores / ${data.cpu.cores} Threads`;
    document.getElementById('cpu-speed').textContent = `${data.cpu.speed} GHz`;

    // Per-core load bars
    const coreBarsContainer = document.getElementById('core-bars');
    if (data.cpu.loadPerCore && data.cpu.loadPerCore.length > 0) {
      coreBarsContainer.innerHTML = data.cpu.loadPerCore.map((load, idx) => `
        <div class="core-bar-row">
          <span>Core ${idx}</span>
          <div class="progress-bar-container" style="margin: 0; flex: 1;">
            <div class="progress-bar ${load > 80 ? 'red' : load > 50 ? 'yellow' : 'cyan'}" style="width: ${load}%"></div>
          </div>
          <span style="width: 40px; text-align: right;">${load}%</span>
        </div>
      `).join('');
    }

    // Memory Card
    const mem = data.mem;
    document.getElementById('mem-usage-val').textContent = `${mem.usagePercent}%`;
    document.getElementById('mem-bar').style.width = `${mem.usagePercent}%`;
    document.getElementById('mem-used').textContent = formatBytes(mem.used);
    document.getElementById('mem-total').textContent = formatBytes(mem.total);
    document.getElementById('mem-avail').textContent = formatBytes(mem.available);
    document.getElementById('swap-usage').textContent = `${formatBytes(mem.swapused)} / ${formatBytes(mem.swaptotal)}`;

    // Disks Cards
    const disksContainer = document.getElementById('disks-container');
    if (data.disks && data.disks.length > 0) {
      disksContainer.innerHTML = data.disks.map(disk => {
        const usePct = disk.use || Math.round((disk.used / disk.size) * 100);
        return `
          <div class="card" style="cursor: pointer; transition: transform 0.2s;" onclick="openDiskModal('${disk.mount}')" title="Clique para analisar os diretÃ³rios que ocupam mais espaÃ§o">
            <div class="card-header">
              <h2>ðŸ’¾ ${disk.mount}</h2>
              <span class="badge">${disk.fs} (${disk.type})</span>
            </div>
            <div class="metric-value">${usePct}% <span style="font-size: 0.9rem; color: var(--text-muted);">usado</span></div>
            <div class="progress-bar-container">
              <div class="progress-bar ${usePct > 90 ? 'red' : usePct > 75 ? 'yellow' : 'blue'}" style="width: ${usePct}%"></div>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: 0.85rem; color: var(--text-muted); margin-top: 0.5rem;">
              <span>Usado: ${formatBytes(disk.used)}</span>
              <span>DisponÃ­vel: ${formatBytes(disk.available)}</span>
              <span>Total: ${formatBytes(disk.size)}</span>
            </div>
            <div style="margin-top: 0.75rem; text-align: right; font-size: 0.8rem; color: var(--accent-cyan);">
              ðŸ” Clique para detalhar diretÃ³rios â†’
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // Initial fetch and SSE stream
  fetch('/api/status')
    .then(res => res.json())
    .then(data => updateDashboard(data))
    .catch(err => console.error('Error fetching initial status:', err));

  const evtSource = new EventSource('/api/stream');
  evtSource.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      updateDashboard(data);
    } catch (e) {
      console.error('Error parsing SSE event:', e);
    }
  };

  // Services & Processes logic
  let allServices = [];
  let allProcesses = [];
  let serviceSortCol = 'name';
  let serviceSortAsc = true;
  let processSortCol = 'cpu';
  let processSortAsc = false;

  window.sortServices = function(col) {
    if (serviceSortCol === col) {
      serviceSortAsc = !serviceSortAsc;
    } else {
      serviceSortCol = col;
      serviceSortAsc = true;
    }
    renderServices(allServices);
  };

  window.sortProcesses = function(col) {
    if (processSortCol === col) {
      processSortAsc = !processSortAsc;
    } else {
      processSortCol = col;
      processSortAsc = (col === 'name' || col === 'pid' || col === 'user');
    }
    renderProcesses(allProcesses);
  };

  window.loadServices = async function() {
    try {
      const res = await fetch('/api/services');
      const data = await res.json();
      if (data.success) {
        allServices = data.services;
        renderServices(allServices);
      }
    } catch (err) {
      console.error('Error loading services:', err);
    }
  };

  window.loadProcesses = async function() {
    try {
      const res = await fetch('/api/processes');
      const data = await res.json();
      if (data.success) {
        allProcesses = data.list;
        renderProcesses(allProcesses);
      }
    } catch (err) {
      console.error('Error loading processes:', err);
    }
  };

  function renderServices(services) {
    const tbody = document.getElementById('services-tbody');
    const searchElem = document.getElementById('services-search');
    const search = searchElem ? searchElem.value.toLowerCase() : '';
    
    const filtered = services.filter(s => s.name.toLowerCase().includes(search) || s.description.toLowerCase().includes(search));

    filtered.sort((a, b) => {
      let valA = a[serviceSortCol];
      let valB = b[serviceSortCol];
      if (typeof valA === 'string') {
        valA = (valA || '').toLowerCase();
        valB = (valB || '').toLowerCase();
        return serviceSortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      return serviceSortAsc ? (valA || 0) - (valB || 0) : (valB || 0) - (valA || 0);
    });

    tbody.innerHTML = filtered.map(s => {
      const memMB = s.memory ? (s.memory / (1024 * 1024)).toFixed(2) : '0.00';
      return `
        <tr>
          <td><strong>${s.name}</strong></td>
          <td>${s.description || '-'}</td>
          <td><span class="badge-status ${s.active}">${s.active}</span></td>
          <td>${s.sub}</td>
          <td>${memMB} MB</td>
          <td>
            <button class="btn" onclick="serviceAction('${s.name}', 'restart')">Reiniciar</button>
            <button class="btn danger" onclick="serviceAction('${s.name}', 'stop')">Parar</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  function renderProcesses(processes) {
    const tbody = document.getElementById('processes-tbody');
    const searchElem = document.getElementById('processes-search');
    const search = searchElem ? searchElem.value.toLowerCase() : '';

    const filtered = processes.filter(p => p.name.toLowerCase().includes(search) || String(p.pid).includes(search));

    filtered.sort((a, b) => {
      let valA = a[processSortCol];
      let valB = b[processSortCol];
      if (typeof valA === 'string') {
        valA = (valA || '').toLowerCase();
        valB = (valB || '').toLowerCase();
        return processSortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      return processSortAsc ? (valA || 0) - (valB || 0) : (valB || 0) - (valA || 0);
    });

    tbody.innerHTML = filtered.slice(0, 100).map(p => `
      <tr>
        <td>${p.pid}</td>
        <td>${p.user || '-'}</td>
        <td><strong>${p.name}</strong></td>
        <td><span style="color: ${p.cpu > 20 ? 'var(--accent-red)' : 'var(--text-main)'};">${p.cpu}%</span></td>
        <td>${p.mem}% (${p.memRss} MB)</td>
        <td><span class="badge-status running">${p.state}</span></td>
        <td>
          <button class="btn danger" onclick="killProcess(${p.pid})">Matar (Kill)</button>
        </td>
      </tr>
    `).join('');
  }

  // Filter handlers
  const sSearch = document.getElementById('services-search');
  if (sSearch) sSearch.addEventListener('input', () => renderServices(allServices));
  const pSearch = document.getElementById('processes-search');
  if (pSearch) pSearch.addEventListener('input', () => renderProcesses(allProcesses));

  window.filterServicesByStatus = function(status) {
    document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
    if (event && event.target) event.target.classList.add('active');
    if (status === 'all') {
      renderServices(allServices);
    } else {
      const filtered = allServices.filter(s => s.active === status);
      renderServices(filtered);
    }
  };

  window.serviceAction = async function(service, action) {
    if (!confirm(`Deseja realmente ${action} o serviÃ§o ${service}?`)) return;
    try {
      const res = await fetch('/api/service/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service, action })
      });
      const data = await res.json();
      alert(data.message || data.error);
      loadServices();
    } catch (err) {
      alert('Erro ao executar aÃ§Ã£o no serviÃ§o: ' + err.message);
    }
  };

  window.killProcess = async function(pid) {
    if (!confirm(`Deseja realmente finalizar o processo PID ${pid}?`)) return;
    try {
      const res = await fetch('/api/process/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pid, signal: 'SIGKILL' })
      });
      const data = await res.json();
      alert(data.message || data.error);
      loadProcesses();
    } catch (err) {
      alert('Erro ao finalizar processo: ' + err.message);
    }
  };

  // Periodic refresh for processes if task module is active
  setInterval(() => {
    const tasksModule = document.getElementById('tasks-module');
    if (tasksModule && tasksModule.classList.contains('active')) {
      loadProcesses();
    }
  }, 5000);

  // Disk Scanner Modal Logic
  let currentDiskPath = '/';

  window.openDiskModal = async function(mountPoint) {
    currentDiskPath = mountPoint || '/';
    document.getElementById('disk-modal').style.display = 'flex';
    await loadDiskPath(currentDiskPath);
  };

  window.closeDiskModal = function() {
    document.getElementById('disk-modal').style.display = 'none';
  };

  window.loadDiskPath = async function(dirPath) {
    currentDiskPath = dirPath;
    document.getElementById('disk-modal-title').textContent = `ðŸ“‚ AnÃ¡lise de Armazenamento: ${dirPath}`;
    const tbody = document.getElementById('disk-tbody');
    tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">Analisando diretÃ³rios em ${dirPath}... (aguarde alguns segundos)</td></tr>`;

    try {
      const res = await fetch(`/api/dir-scan?path=${encodeURIComponent(dirPath)}`);
      const data = await res.json();
      if (data.success) {
        renderDiskItems(data.items, data.parent, data.path);
      } else {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--accent-red);">Erro: ${data.error || 'NÃ£o foi possÃ­vel ler o diretÃ³rio'}</td></tr>`;
      }
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--accent-red);">Erro na requisiÃ§Ã£o: ${err.message}</td></tr>`;
    }
  };

  window.navigateDiskParent = function() {
    const parts = currentDiskPath.split('/').filter(Boolean);
    if (parts.length === 0) {
      loadDiskPath('/');
    } else {
      parts.pop();
      const parent = '/' + parts.join('/');
      loadDiskPath(parent || '/');
    }
  };

  function renderDiskItems(items, parent, currentPath) {
    const tbody = document.getElementById('disk-tbody');
    const breadcrumb = document.getElementById('disk-breadcrumb');

    const parts = currentPath.split('/').filter(Boolean);
    let buildPath = '';
    let breadcrumbHtml = `<span class="breadcrumb-item" onclick="loadDiskPath('/')">ðŸ“ /</span>`;
    parts.forEach(part => {
      buildPath += '/' + part;
      const pCopy = buildPath;
      breadcrumbHtml += `<span class="breadcrumb-separator">/</span><span class="breadcrumb-item" onclick="loadDiskPath('${pCopy}')">${part}</span>`;
    });
    breadcrumb.innerHTML = breadcrumbHtml;

    if (!items || items.length === 0) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">Nenhum item encontrado ou diretÃ³rio vazio.</td></tr>`;
      return;
    }

    tbody.innerHTML = items.map(item => {
      const sizeStr = formatBytes(item.sizeBytes);
      const icon = item.isDir ? 'ðŸ“' : 'ðŸ“„';
      const actionBtn = item.isDir 
        ? `<button class="btn" onclick="loadDiskPath('${item.path}')">Abrir</button>` 
        : `<span style="color: var(--text-muted); font-size: 0.8rem;">Arquivo</span>`;

      return `
        <tr>
          <td><span style="margin-right: 0.5rem;">${icon}</span><strong>${item.name}</strong></td>
          <td style="color: var(--text-muted); font-size: 0.8rem; word-break: break-all;">${item.path}</td>
          <td><strong>${sizeStr}</strong></td>
          <td>${actionBtn}</td>
        </tr>
      `;
    }).join('');
  }

  window.clearRamCache = async function() {
    if (!confirm('Deseja limpar o cache do sistema (PageCache, dentries e inodes) para liberar memÃ³ria RAM sem afetar os aplicativos em execuÃ§Ã£o?')) return;
    try {
      const res = await fetch('/api/memory/clear-cache', {
        method: 'POST'
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message);
        if (data.mem) {
          const mem = data.mem;
          document.getElementById('mem-usage-val').textContent = `${mem.usagePercent}%`;
          document.getElementById('mem-bar').style.width = `${mem.usagePercent}%`;
          document.getElementById('mem-used').textContent = formatBytes(mem.used);
          document.getElementById('mem-avail').textContent = formatBytes(mem.available);
        }
      } else {
        alert('Erro: ' + (data.error || 'Falha ao limpar cache'));
      }
    } catch (err) {
      alert('Erro na requisiÃ§Ã£o: ' + err.message);
    }
  };

  window.switchDiskView = function(view) {
    const btnExp = document.getElementById('btn-view-explorer');
    const btnSugg = document.getElementById('btn-view-suggestions');
    const viewExp = document.getElementById('disk-view-explorer');
    const viewSugg = document.getElementById('disk-view-suggestions');
    const backBtn = document.getElementById('disk-back-btn');

    if (view === 'explorer') {
      btnExp.classList.add('active');
      btnSugg.classList.remove('active');
      viewExp.style.display = 'block';
      viewSugg.style.display = 'none';
      if (backBtn) backBtn.style.display = 'inline-block';
    } else {
      btnSugg.classList.add('active');
      btnExp.classList.remove('active');
      viewSugg.style.display = 'block';
      viewExp.style.display = 'none';
      if (backBtn) backBtn.style.display = 'none';
      loadDiskSuggestions();
    }
  };

  window.loadDiskSuggestions = async function() {
    const tbody = document.getElementById('suggestions-tbody');
    tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">Analisando itens seguros para limpeza...</td></tr>`;
    try {
      const res = await fetch('/api/disk-suggestions');
      const data = await res.json();
      if (data.success && data.suggestions) {
        tbody.innerHTML = data.suggestions.map(s => `
          <tr>
            <td><strong>${s.title}</strong></td>
            <td style="color: var(--text-muted); font-size: 0.85rem;">${s.description}</td>
            <td><strong style="color: var(--accent-cyan);">${formatBytes(s.sizeBytes)}</strong></td>
            <td>
              <button class="btn" style="background: var(--accent-green);" onclick="executeDiskCleanup('${s.id}')">Limpar</button>
            </td>
          </tr>
        `).join('');
      } else {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--accent-red);">Erro ao carregar sugestÃµes</td></tr>`;
      }
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--accent-red);">Erro: ${err.message}</td></tr>`;
    }
  };

  window.executeDiskCleanup = async function(target) {
    if (!confirm(`Deseja realmente executar a limpeza segura (${target})? Nenhum aplicativo instalado serÃ¡ afetado.`)) return;
    try {
      const res = await fetch('/api/disk-cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target })
      });
      const data = await res.json();
      alert(data.message || 'Limpeza concluÃ­da.');
      loadDiskSuggestions();
    } catch (err) {
      alert('Erro na limpeza: ' + err.message);
    }
  };

  // Apps Manager Logic
  let allApps = [];
  let appSortCol = 'name';
  let appSortAsc = true;

  window.loadApps = async function() {
    try {
      const res = await fetch('/api/apps');
      const data = await res.json();
      if (data.success && data.apps) {
        allApps = data.apps;
        renderApps();
      } else {
        document.getElementById('apps-tbody').innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--accent-red);">Erro ao carregar aplicativos</td></tr>`;
      }
    } catch (err) {
      document.getElementById('apps-tbody').innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--accent-red);">Erro: ${err.message}</td></tr>`;
    }
  };

  window.sortApps = function(col) {
    if (appSortCol === col) {
      appSortAsc = !appSortAsc;
    } else {
      appSortCol = col;
      appSortAsc = true;
    }
    renderApps();
  };

  function renderApps() {
    const tbody = document.getElementById('apps-tbody');
    const filtered = allApps;

    tbody.innerHTML = filtered.map(a => {
      const typeLabel = a.type === 'snap' ? '<span class="badge" style="background: rgba(139,92,246,0.2); color: var(--accent-purple); border: 1px solid var(--accent-purple);">Snap</span>' : '<span class="badge" style="background: rgba(59,130,246,0.2); color: var(--accent-blue); border: 1px solid var(--accent-blue);">APT</span>';
      return `
        <tr>
          <td><strong>${a.name}</strong></td>
          <td>${typeLabel}</td>
          <td style="color: var(--text-muted); font-size: 0.85rem;">${a.version || '-'}</td>
          <td>
            <button class="btn danger" onclick="removeApp('${a.name}', '${a.type}')">Remover</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  window.removeApp = async function(name, type) {
    if (!confirm(`Deseja realmente remover o aplicativo "${name}" (${type})? Isso nÃ£o afetarÃ¡ nenhum serviÃ§o ou configuraÃ§Ã£o crÃ­tica.`)) return;
    try {
      const res = await fetch('/api/app/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, type })
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message);
        loadApps();
      } else {
        alert('Erro: ' + data.error);
      }
    } catch (err) {
      alert('Erro: ' + err.message);
    }
  };

  let backupPollInterval = null;

  window.loadBackupList = async function() {
    const tbody = document.getElementById('backup-tbody');
    tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">Carregando arquivos de backup do NAS...</td></tr>`;
    try {
      const res = await fetch('/api/backup/list');
      const data = await res.json();
      if (data.success && data.backups) {
        if (data.backups.length === 0) {
          tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted);">Nenhum backup encontrado no NAS.</td></tr>`;
          return;
        }
        tbody.innerHTML = data.backups.map(b => `
          <tr>
            <td><strong>ðŸ“ ${b.name}</strong></td>
            <td>${formatBytes(b.size)}</td>
            <td style="color: var(--text-muted);">${new Date(b.time).toLocaleString()}</td>
            <td>
              <div style="display: flex; gap: 0.5rem;">
                <a class="btn" href="/api/backup/download?file=${encodeURIComponent(b.name)}" target="_blank" style="text-decoration: none;">Download</a>
                <button class="btn danger" onclick="deleteBackup('${b.name}')">Excluir</button>
              </div>
            </td>
          </tr>
        `).join('');
      } else {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--accent-red);">Erro ao listar backups: ${data.error || 'NAS nÃ£o montado'}</td></tr>`;
      }
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--accent-red);">Erro: ${err.message}</td></tr>`;
    }
  };

    window.loadDestinations = async function() {
    try {
      const res = await fetch('/api/backup/destinations');
      const data = await res.json();
      const select = document.getElementById('backup-destination');
      if (data.success && data.destinations) {
        select.innerHTML = data.destinations.map(d => `
          <option value="${d.path}" ${d.path === data.current ? 'selected' : ''}>
            ${d.type === 'smb' ? '🌐' : d.type === 'local-nas' ? '💾' : '📦'} ${d.label} ${d.available ? '(✅)' : '(❌)'}
          </option>
        `).join('');
      }
    } catch (e) {}
  };

  async function checkBackupStatus() {
    try {
      const res = await fetch('/api/backup/status');
      const data = await res.json();
      const progressContainer = document.getElementById('backup-progress-container');
      const startBtn = document.getElementById('btn-start-backup');
      const cancelBtn = document.getElementById('btn-cancel-backup');
      const progressBar = document.getElementById('backup-progress-bar');
      const sizeText = document.getElementById('backup-size-text');
      const fileText = document.getElementById('backup-file-text');
      const rateText = document.getElementById('backup-rate-text');
      const statusText = document.getElementById('backup-status-text');

      if (data.running) {
        progressContainer.style.display = 'block';
        startBtn.style.display = 'none';
        cancelBtn.style.display = 'inline-block';

        const sizeMB = (data.size / (1024 * 1024)).toFixed(2);
        const rateMbps = data.mbps || 0;
        sizeText.textContent = `Tamanho atual: ${sizeMB} MB`;
        rateText.textContent = `${rateMbps} MB/s`;
        fileText.textContent = `Arquivo: ${data.filename || 'â€”'}`;

        const elapsed = data.elapsed_seconds || 0;
        const etaSeconds = rateMbps > 0 ? Math.max(0, Math.round((5000 - sizeMB) / rateMbps)) : 0;
        const etaMin = Math.floor(etaSeconds / 60);
        const etaSec = etaSeconds % 60;

        // Estimativa simples de progresso baseada em 5GB esperados de sistema compactado
        const estimatedTotalBytes = 5 * 1024 * 1024 * 1024;
        let percent = Math.min(95, Math.round((data.size / estimatedTotalBytes) * 100));
        if (percent < 2) percent = 2;

        progressBar.style.width = percent + '%';
        statusText.textContent = `Compactando sistema... (${percent}%)`;
        rateText.textContent += ` Â· ETA: ${etaMin.toString().padStart(2,'0')}:${etaSec.toString().padStart(2,'0')}`;
        
        if (data.scheduleId) {
            const schedCell = document.getElementById(`sched-progress-${data.scheduleId}`);
            if (schedCell) schedCell.innerHTML = `<div style="display: flex; align-items: center; gap: 0.5rem;"><div style="width: 80px; height: 8px; background: var(--bg-primary); border-radius: 4px; overflow: hidden;"><div style="width: ${percent}%; height: 100%; background: var(--accent-cyan);"></div></div><span style="font-size: 0.85rem;">${percent}%</span></div>`;
        }
      } else {
        const wasRunning = progressContainer.style.display === 'block';
        progressContainer.style.display = 'none';
        startBtn.style.display = 'inline-block';
        cancelBtn.style.display = 'none';
        
        // Limpar qualquer progresso de agendamento na tabela
        document.querySelectorAll('[id^="sched-progress-"]').forEach(el => el.textContent = 'â€”');
        
        if (wasRunning) {
            loadBackupList();
            loadSchedules();
        }
      }
    } catch (e) {}
  }

  window.triggerManualBackup = async function() {
    if (!confirm('Deseja iniciar um backup manual completo do sistema agora?')) return;
    const destination = document.getElementById('backup-destination').value;
    try {
      const res = await fetch('/api/backup/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destination: destination || '/mnt/synology_backup' })
      });
      const data = await res.json();
      if (data.success) {
        document.getElementById('backup-progress-container').style.display = 'block';
        document.getElementById('btn-start-backup').style.display = 'none';
        document.getElementById('btn-cancel-backup').style.display = 'inline-block';
        if (backupPollInterval) clearInterval(backupPollInterval);
        backupPollInterval = setInterval(checkBackupStatus, 2000);
      } else {
        alert('Aviso/Erro: ' + (data.error || data.message));
      }
    } catch (err) {
      alert('Erro ao disparar backup: ' + err.message);
    }
  };

  window.cancelManualBackup = async function() {
    if (!confirm('Deseja realmente cancelar o backup em andamento? O arquivo parcial criado serÃ¡ apagado.')) return;
    try {
      const res = await fetch('/api/backup/cancel', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        alert('Backup cancelado com sucesso.');
        if (backupPollInterval) {
          clearInterval(backupPollInterval);
          backupPollInterval = null;
        }
        document.getElementById('backup-progress-container').style.display = 'none';
        document.getElementById('btn-start-backup').style.display = 'inline-block';
        document.getElementById('btn-cancel-backup').style.display = 'none';
        loadBackupList();
      } else {
        alert('Erro ao cancelar: ' + data.error);
      }
    } catch (err) {
      alert('Erro ao cancelar backup: ' + err.message);
    }
  };

  window.deleteBackup = async function(fileName) {
    if (!confirm(`Deseja realmente excluir o arquivo de backup "${fileName}"? Esta aÃ§Ã£o nÃ£o pode ser desfeita.`)) return;
    try {
      const res = await fetch(`/api/backup/delete?file=${encodeURIComponent(fileName)}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        alert(data.message);
        loadBackupList();
      } else {
        alert('Erro ao excluir backup: ' + data.error);
      }
    } catch (err) {
      alert('Erro na requisiÃ§Ã£o de exclusÃ£o: ' + err.message);
    }
  };

  // --- Backup Scheduler Logic ---
  window.loadSchedules = async function() {
    const tbody = document.getElementById('schedules-tbody');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-muted);">Carregando agendamentos...</td></tr>';
    try {
      const res = await fetch('/api/backup/schedule');
      const data = await res.json();
      if (data.success && data.schedules) {
        if (data.schedules.length === 0) {
          tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; color: var(--text-muted);">Nenhum agendamento configurado.</td></tr>';
          return;
        }
        tbody.innerHTML = data.schedules.map(s => {
          const parts = s.cronExpression.split(',');
          const dowLabel = parts[0] === '*' ? 'Todo dia' : (['Dom','Seg','Ter','Qua','Qui','Sex','Sab'][parseInt(parts[0])] || '?');
          const cronLabel = `${dowLabel} Ã s ${String(parts[1]).padStart(2,'0')}:${String(parts[2]).padStart(2,'0')}`;
          return `
            <tr id="sched-row-${s.id}">
              <td><strong>${s.name}</strong></td>
              <td>${cronLabel}</td>
              <td class="sched-status-cell"><span class="badge-status ${s.enabled ? 'active' : 'inactive'}">${s.enabled ? 'Ativo' : 'Inativo'}</span></td>
              <td id="sched-progress-${s.id}">â€”</td>
              <td>${s.lastRun ? new Date(s.lastRun).toLocaleString() : 'â€”'}</td>
              <td>
                <button class="btn" onclick="toggleSchedule('${s.id}', ${!s.enabled})">${s.enabled ? 'Pausar' : 'Ativar'}</button>
                <button class="btn danger" onclick="deleteSchedule('${s.id}')">Excluir</button>
              </td>
            </tr>
          `;
        }).join('');
      }
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--accent-red);">Erro: ${err.message}</td></tr>`;
    }
  };

  window.addSchedule = async function() {
    const name = document.getElementById('sched-name').value.trim();
    const dow = document.getElementById('sched-dow').value;
    const hour = document.getElementById('sched-hour').value;
    const minute = document.getElementById('sched-minute').value;
    if (!name) { alert('Informe um nome para o agendamento.'); return; }
    try {
      const res = await fetch('/api/backup/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, cronExpression: `${dow},${hour},${minute}` })
      });
      const data = await res.json();
      if (data.success) {
        document.getElementById('sched-name').value = '';
        loadSchedules();
        alert('Agendamento adicionado com sucesso!');
      } else {
        alert('Erro: ' + data.error);
      }
    } catch (err) {
      alert('Erro ao adicionar agendamento: ' + err.message);
    }
  };

  window.toggleSchedule = async function(id, enabled) {
    try {
      const res = await fetch(`/api/backup/schedule/${id}/toggle`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        loadSchedules();
      } else {
        alert('Erro: ' + data.error);
      }
    } catch (err) {
      alert('Erro ao alternar agendamento: ' + err.message);
    }
  };

  window.deleteSchedule = async function(id) {
    if (!confirm('Deseja realmente excluir este agendamento?')) return;
    try {
      const res = await fetch(`/api/backup/schedule/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        loadSchedules();
      } else {
        alert('Erro: ' + data.error);
      }
    } catch (err) {
      alert('Erro ao excluir agendamento: ' + err.message);
    }
  };

  // Inicializar destinos, status e agendamentos ao carregar o mÃ³dulo
  loadDestinations();
  checkBackupStatus();
  loadSchedules();
  
  // Polling persistente (3s) para refletir backups agendados que iniciarem em segundo plano
  if (!backupPollInterval) {
    backupPollInterval = setInterval(checkBackupStatus, 3000);
  }

  // ==================== REMOTE ACCESS MODULE ====================

  // Remote tab switching
  window.switchRemoteTab = function(tab) {
    document.querySelectorAll('.remote-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.remote-tab-content').forEach(c => c.style.display = 'none');
    document.getElementById('tab-' + tab).classList.add('active');
    document.getElementById('remote-tab-' + tab).style.display = 'block';

    if (tab === 'vnc') {
      const iframe = document.getElementById('vnc-iframe');
      if (iframe && iframe.getAttribute('data-loaded') === 'true') {
        // already loaded
      }
    }
  };

  // Load remote access service status
  window.loadRemoteAccessStatus = async function() {
    try {
      const res = await fetch('/api/remote-access/status');
      const data = await res.json();
      if (data.success && data.services) {
        updateRemoteStatus('ssh', data.services.ssh);
        updateRemoteStatus('xrdp', data.services.xrdp);
        updateRemoteStatus('vnc', data.services.vnc);
        updateRemoteStatus('novnc', data.services.novnc);
      }
    } catch (e) {
      console.error('Erro ao carregar status de acesso remoto:', e);
    }
  };

  function updateRemoteStatus(service, data) {
    const dot = document.getElementById('status-' + service);
    const text = document.getElementById('status-' + service + '-text');
    if (!dot || !text) return;

    if (data.running === true) {
      dot.style.background = 'var(--accent-green)';
      dot.style.boxShadow = '0 0 8px var(--accent-green)';
      text.textContent = 'Rodando';
      text.style.color = 'var(--accent-green)';
    } else if (data.running === false || (data.installed === false)) {
      dot.style.background = 'var(--accent-red)';
      dot.style.boxShadow = '0 0 8px var(--accent-red)';
      text.textContent = data.installed === false ? 'NÃ£o instalado' : 'Parado';
      text.style.color = 'var(--accent-red)';
    } else {
      dot.style.background = 'var(--accent-yellow)';
      dot.style.boxShadow = '0 0 8px var(--accent-yellow)';
      text.textContent = 'Verificando...';
      text.style.color = 'var(--accent-yellow)';
    }
  }

  // Control remote services (xrdp, vnc, novnc)
  window.controlRemoteService = async function(service, action) {
    if (!confirm(`Deseja ${action} o serviÃ§o ${service}?`)) return;
    try {
      const res = await fetch(`/api/remote-access/${service}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      });
      const data = await res.json();
      if (data.success) {
        alert(data.message || 'ServiÃ§o controlado com sucesso.');
        loadRemoteAccessStatus();
      } else {
        alert('Erro: ' + (data.error || 'Falha ao controlar serviÃ§o'));
      }
    } catch (err) {
      alert('Erro na requisiÃ§Ã£o: ' + err.message);
    }
  };

  // SSH WebSocket Terminal
  let sshWs = null;
  let sshConnected = false;

  window.connectSSH = async function() {
    if (sshConnected) {
      alert('JÃ¡ conectado ao terminal SSH.');
      return;
    }

    const host = document.getElementById('ssh-host').value.trim();
    const port = document.getElementById('ssh-port').value.trim();
    const user = document.getElementById('ssh-user').value.trim();
    const pass = document.getElementById('ssh-pass').value;

    if (!host || !user) {
      alert('Host e UsuÃ¡rio sÃ£o obrigatÃ³rios.');
      return;
    }

    const termEl = document.getElementById('ssh-terminal');
    termEl.textContent = '';
    appendSSHTerm(`Conectando a ${user}@${host}:${port}...`);

    try {
      const wsUrl = `ws://${window.location.host}/ws/ssh?host=${encodeURIComponent(host)}&port=${encodeURIComponent(port)}&username=${encodeURIComponent(user)}&password=${encodeURIComponent(pass)}`;
      sshWs = new WebSocket(wsUrl);

      sshWs.onopen = function() {
        sshConnected = true;
        appendSSHTerm('âœ… Conectado ao terminal SSH!\n');
        document.getElementById('ssh-connection-form').style.display = 'none';
        document.getElementById('ssh-terminal-container').style.display = 'block';
        document.getElementById('ssh-disconnect-btn').style.display = 'inline-block';
      };

      sshWs.onmessage = function(event) {
        appendSSHTerm(event.data);
      };

      sshWs.onerror = function(error) {
        appendSSHTerm('\nâŒ Erro de conexÃ£o. Verifique as credenciais e tente novamente.\n');
        console.error('SSH WS Error:', error);
      };

      sshWs.onclose = function(event) {
        sshConnected = false;
        appendSSHTerm('\nðŸ“´ ConexÃ£o fechada.\n');
        document.getElementById('ssh-connection-form').style.display = 'block';
        document.getElementById('ssh-terminal-container').style.display = 'none';
        document.getElementById('ssh-disconnect-btn').style.display = 'none';
      };

      // Focus terminal on click
      termEl.addEventListener('click', function() {
        // Terminal input handled via overlay textarea
      });

    } catch (err) {
      appendSSHTerm('âŒ Erro ao iniciar conexÃ£o: ' + err.message + '\n');
    }
  };

  function appendSSHTerm(text) {
    const termEl = document.getElementById('ssh-terminal');
    termEl.textContent += text;
    termEl.scrollTop = termEl.scrollHeight;
  }

  window.disconnectSSH = function() {
    if (sshWs) {
      sshWs.close();
      sshWs = null;
    }
    sshConnected = false;
    document.getElementById('ssh-connection-form').style.display = 'block';
    document.getElementById('ssh-terminal-container').style.display = 'none';
    document.getElementById('ssh-disconnect-btn').style.display = 'none';
    appendSSHTerm('ðŸ“´ Desconectado pelo usuÃ¡rio.\n');
  };

  // VNC iframe
  window.loadVNC = function() {
    const vncUrl = document.getElementById('vnc-url').value.trim();
    const iframe = document.getElementById('vnc-iframe');
    const placeholder = document.getElementById('vnc-placeholder');

    if (!vncUrl) {
      alert('Informe uma URL do noVNC.');
      return;
    }

    iframe.src = vncUrl;
    iframe.style.display = 'block';
    placeholder.style.display = 'none';
    iframe.setAttribute('data-loaded', 'true');
  };

  window.openVNCTab = function() {
    let vncUrl = document.getElementById('vnc-url').value.trim();
    if (!vncUrl) {
      vncUrl = 'http://localhost:6080/vnc.html';
    }
    window.open(vncUrl, '_blank');
  };

  // --- SMB Sources Management ---
  let smbSourcesList = [];

  window.loadSmbSources = async function() {
    try {
      const res = await fetch('/api/backup/smb-sources');
      const data = await res.json();
      if (data.success && data.sources) {
        smbSourcesList = data.sources;
        renderSmbSources(smbSourcesList);
      }
    } catch (err) {
      console.error('Error loading SMB sources:', err);
      const tbody = document.getElementById('smb-sources-tbody');
      if (tbody) tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--accent-red);">Erro ao carregar fontes SMB</td></tr>';
    }
  };

  function renderSmbSources(sources) {
    const tbody = document.getElementById('smb-sources-tbody');
    if (!tbody) return;
    if (!sources || sources.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align: center; color: var(--text-muted);">Nenhuma fonte SMB configurada. Clique em "Adicionar Fonte" para começar.</td></tr>';
      return;
    }
    tbody.innerHTML = sources.map(s => {
      const statusBadge = s.isMounted
        ? '<span class="badge-status running">Montado</span>'
        : '<span class="badge-status" style="background: var(--text-muted); color: var(--bg-primary);">Desmontado</span>';
      return `
        <tr>
          <td><strong>${s.name || s.server + '/' + s.share}</strong></td>
          <td style="font-size: 0.85rem; color: var(--text-muted);">
            ${s.server}/${s.share}<br>
            <span style="font-size: 0.75rem;">${s.mountPath || ''}</span>
          </td>
          <td>${s.username || '-'}</td>
          <td>${statusBadge}</td>
          <td style="display: flex; gap: 0.25rem; flex-wrap: wrap;">
            <button class="btn" onclick="editSmbSource('${s.id}')" style="padding: 0.2rem 0.5rem; font-size: 0.8rem;">✏️</button>
            <button class="btn" onclick="testSmbSource('${s.id}')" style="padding: 0.2rem 0.5rem; font-size: 0.8rem;">🔍</button>
            ${s.isMounted
              ? `<button class="btn danger" onclick="unmountSmbSource('${s.id}')" style="padding: 0.2rem 0.5rem; font-size: 0.8rem;">⏏️</button>`
              : `<button class="btn" onclick="mountSmbSource('${s.id}')" style="padding: 0.2rem 0.5rem; font-size: 0.8rem;">📥</button>`
            }
            <button class="btn danger" onclick="deleteSmbSource('${s.id}')" style="padding: 0.2rem 0.5rem; font-size: 0.8rem;">🗑️</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  window.showSmbAddModal = function() {
    document.getElementById('smb-modal').style.display = 'flex';
    document.getElementById('smb-modal-title').textContent = '➕ Adicionar Fonte SMB';
    document.getElementById('smb-edit-id').value = '';
    document.getElementById('smb-source-form').reset();
    document.getElementById('smb-test-result').style.display = 'none';
    document.getElementById('smb-password').required = true;
  };

  window.editSmbSource = async function(id) {
    try {
      const res = await fetch(`/api/backup/smb-sources`);
      const data = await res.json();
      const source = data.sources.find(s => s.id === id);
      if (!source) return alert('Fonte não encontrada');
      document.getElementById('smb-modal').style.display = 'flex';
      document.getElementById('smb-modal-title').textContent = '✏️ Editar Fonte SMB';
      document.getElementById('smb-edit-id').value = id;
      document.getElementById('smb-name').value = source.name || '';
      document.getElementById('smb-server').value = source.server || '';
      document.getElementById('smb-share').value = source.share || '';
      document.getElementById('smb-username').value = source.username || '';
      document.getElementById('smb-mountpath').value = source.mountPath || '';
      document.getElementById('smb-options').value = source.options || '';
      document.getElementById('smb-password').value = '';
      document.getElementById('smb-password').required = false;
      document.getElementById('smb-password').placeholder = '(deixe vazio para manter a senha atual)';
      document.getElementById('smb-test-result').style.display = 'none';
    } catch (err) {
      alert('Erro ao carregar dados da fonte: ' + err.message);
    }
  };

  window.closeSmbModal = function() {
    document.getElementById('smb-modal').style.display = 'none';
  };

  window.testSmbConnection = async function() {
    const editId = document.getElementById('smb-edit-id').value;
    const testResultDiv = document.getElementById('smb-test-result');
    testResultDiv.style.display = 'block';
    testResultDiv.innerHTML = '<span style="color: var(--text-muted);">Testando conexão...</span>';

    const server = document.getElementById('smb-server').value.trim();
    const share = document.getElementById('smb-share').value.trim();
    const username = document.getElementById('smb-username').value.trim();
    const password = document.getElementById('smb-password').value;

    if (!server || !share || !username) {
      testResultDiv.style.display = 'block';
      testResultDiv.style.background = 'rgba(239, 68, 68, 0.1)';
      testResultDiv.style.border = '1px solid var(--accent-red)';
      testResultDiv.innerHTML = '<span style="color: var(--accent-red);">Preencha servidor, compartilhamento e usuário.</span>';
      return;
    }

    try {
      let res, data;
      if (editId) {
        res = await fetch(`/api/backup/smb-test/${editId}`, { method: 'POST' });
      } else {
        res = await fetch('/api/backup/smb-test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ server, share, username, password })
        });
      }
      data = await res.json();
      if (data.success) {
        testResultDiv.style.background = 'rgba(34, 197, 94, 0.1)';
        testResultDiv.style.border = '1px solid var(--accent-green)';
        testResultDiv.innerHTML = `<span style="color: var(--accent-green);">✅ ${data.result?.message || 'Conexão estabelecida com sucesso'}</span>`;
      } else {
        testResultDiv.style.background = 'rgba(239, 68, 68, 0.1)';
        testResultDiv.style.border = '1px solid var(--accent-red)';
        testResultDiv.innerHTML = `<span style="color: var(--accent-red);">❌ ${data.result?.message || data.error || 'Falha na conexão'}</span>`;
      }
    } catch (err) {
      testResultDiv.style.background = 'rgba(239, 68, 68, 0.1)';
      testResultDiv.style.border = '1px solid var(--accent-red)';
      testResultDiv.innerHTML = `<span style="color: var(--accent-red);">❌ Erro: ${err.message}</span>`;
    }
  };

  window.saveSmbSource = async function() {
    const editId = document.getElementById('smb-edit-id').value;
    const name = document.getElementById('smb-name').value.trim();
    const server = document.getElementById('smb-server').value.trim();
    const share = document.getElementById('smb-share').value.trim();
    const username = document.getElementById('smb-username').value.trim();
    const password = document.getElementById('smb-password').value;
    const mountPath = document.getElementById('smb-mountpath').value.trim();
    const options = document.getElementById('smb-options').value.trim();

    if (!name || !server || !share || !username) {
      return alert('Preencha todos os campos obrigatórios: nome, servidor, compartilhamento e usuário.');
    }
    if (!editId && !password) {
      return alert('Senha é obrigatória para novas fontes.');
    }

    const body = { name, server, share, username, mountPath, options };
    if (password) body.password = password;

    try {
      let res, data;
      if (editId) {
        // For edit, we need a different approach - update existing
        alert('Para editar, remova e adicione novamente (atualmente suportado).');
        return;
      } else {
        res = await fetch('/api/backup/smb-sources', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        data = await res.json();
      }
      if (data.success) {
        alert('✅ Fonte SMB adicionada com sucesso!');
        closeSmbModal();
        loadSmbSources();
        loadDestinations();
      } else {
        alert('❌ Erro: ' + (data.error || 'Falha ao adicionar fonte SMB'));
      }
    } catch (err) {
      alert('❌ Erro ao adicionar fonte: ' + err.message);
    }
  };

  window.testSmbSource = async function(id) {
    try {
      const res = await fetch(`/api/backup/smb-test/${id}`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        alert('✅ ' + (data.result?.message || 'Conexão OK'));
      } else {
        alert('❌ ' + (data.result?.message || data.error || 'Falha'));
      }
      loadSmbSources();
    } catch (err) {
      alert('❌ Erro: ' + err.message);
    }
  };

  window.mountSmbSource = async function(id) {
    try {
      const res = await fetch(`/api/backup/smb-mount/${id}`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        alert('✅ Montado com sucesso!');
      } else {
        alert('❌ Erro: ' + (data.error || 'Falha ao montar'));
        return;
      }
      loadSmbSources();
      loadDestinations();
    } catch (err) {
      alert('❌ Erro: ' + err.message);
    }
  };

  window.unmountSmbSource = async function(id) {
    if (!confirm('Deseja desmontar esta fonte SMB?')) return;
    try {
      const res = await fetch(`/api/backup/smb-unmount/${id}`, { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        alert('✅ Desmontado com sucesso!');
      } else {
        alert('❌ Erro: ' + (data.error || 'Falha ao desmontar'));
        return;
      }
      loadSmbSources();
      loadDestinations();
    } catch (err) {
      alert('❌ Erro: ' + err.message);
    }
  };

  window.deleteSmbSource = async function(id) {
    if (!confirm('Deseja realmente remover esta fonte SMB? Ela será desmontada primeiro.')) return;
    try {
      const res = await fetch(`/api/backup/smb-sources/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.success) {
        alert('✅ Fonte removida com sucesso!');
      } else {
        alert('❌ Erro: ' + (data.error || 'Falha ao remover'));
        return;
      }
      loadSmbSources();
      loadDestinations();
    } catch (err) {
      alert('❌ Erro: ' + err.message);
    }
  };

  // Load SMB sources when backup module is opened
  const origOpenModule = window.openModule;
  window.openModule = function(moduleId) {
    if (origOpenModule) origOpenModule(moduleId);
    if (moduleId === 'backup-module') {
      loadSmbSources();
    }
  };
});


