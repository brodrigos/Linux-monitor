document.addEventListener('DOMContentLoaded', () => {
  // ==================== AUTENTICAÇÃO ====================
  const AUTH_TOKEN_KEY = 'linux-monitor-token';
  let authToken = localStorage.getItem(AUTH_TOKEN_KEY) || '';
  // Verdadeiro quando o servidor roda sem token (padrão, ou PANEL_AUTH=off).
  let authDisabled = false;

  function showAuthGate(message) {
    const gate = document.getElementById('auth-gate');
    if (!gate) return;
    gate.style.display = 'flex';
    const error = document.getElementById('auth-error');
    if (error && message) error.textContent = message;
  }

  function hideAuthGate() {
    const gate = document.getElementById('auth-gate');
    if (gate) gate.style.display = 'none';
  }

  async function verifyAuth(token) {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch('/api/auth/verify', { headers });
    if (!res.ok) throw new Error('inválido');
    const data = await res.json().catch(() => ({}));
    authDisabled = data.authDisabled === true;
    return data;
  }

  window.submitAuthToken = async function() {
    const input = document.getElementById('auth-token-input');
    const error = document.getElementById('auth-error');
    const token = input ? input.value.trim() : '';

    if (!token) {
      if (error) error.textContent = 'Informe o token.';
      return;
    }

    try {
      await verifyAuth(token);
      localStorage.setItem(AUTH_TOKEN_KEY, token);
      authToken = token;
      if (input) input.value = '';
      if (error) error.textContent = '';
      await onAuthenticated();
    } catch {
      if (error) error.textContent = 'Token inválido. Confira o arquivo .panel-token.';
    }
  };

  function apiFetch(url, options = {}) {
    const headers = new Headers(options.headers || {});
    if (authToken) headers.set('Authorization', `Bearer ${authToken}`);

    return fetch(url, { ...options, headers }).then(res => {
      if (res.status === 401) {
        showAuthGate(authToken ? 'Sessão expirada ou token inválido. Entre novamente.' : '');
        throw new Error('Não autenticado');
      }
      return res;
    });
  }

  async function apiJson(url, options) {
    const res = await apiFetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      throw new Error(data.error || data.message || `Falha na requisição (HTTP ${res.status})`);
    }
    return data;
  }

  let eventSource = null;

  function connectEventStream() {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    if (!authToken && !authDisabled) return;

    const streamUrl = authToken
      ? `/api/status/stream?token=${encodeURIComponent(authToken)}`
      : '/api/status/stream';
    eventSource = new EventSource(streamUrl);
    eventSource.onmessage = event => {
      try {
        updateDashboard(JSON.parse(event.data));
      } catch (err) {
        console.error('Erro no stream de status:', err);
      }
    };
  }

  // Chamado apenas depois que o token foi validado: sem gate e sem reload.
  async function onAuthenticated() {
    hideAuthGate();

    try {
      updateDashboard(await apiJson('/api/status'));
    } catch (err) {
      if (err.message !== 'Não autenticado') console.error('Status inicial:', err);
    }

    connectEventStream();
    fillConnectionInfo();

    // O módulo Backup carrega destinos/agendamentos ao ser aberto.
    const backupModule = document.getElementById('backup-module');
    if (backupModule && backupModule.classList.contains('active')) refreshBackupModule();
  }

  async function initAuth() {
    if (authToken) {
      try {
        await verifyAuth(authToken);
        await onAuthenticated();
        return;
      } catch {
        authToken = '';
        localStorage.removeItem(AUTH_TOKEN_KEY);
      }
    }

    // Sem token válido: só entra direto quando o servidor está sem autenticação (padrão).
    try {
      await verifyAuth('');
      await onAuthenticated();
      return;
    } catch {
      // Precisa de token
    }

    showAuthGate('Informe o token para acessar o painel.');
  }

  // ==================== HELPERS ====================
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes, decimals = 1) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
    const result = value / Math.pow(1024, index);
    return `${parseFloat(result.toFixed(index === 0 ? 0 : decimals))} ${units[index]}`;
  }

  function formatUptime(seconds) {
    const total = Number(seconds);
    if (!Number.isFinite(total) || total <= 0) return '—';
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
  }

  function formatDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('pt-BR');
  }

  function switchTab(containerId, dataKey, panelPrefix, value) {
    const container = document.getElementById(containerId);
    if (!container) return;
    container.querySelectorAll('.module-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset[dataKey] === value);
    });
    container.querySelectorAll('.module-panel').forEach(panel => {
      panel.classList.toggle('active', panel.id === `${panelPrefix}${value}`);
    });
  }

  // Helpers compartilhados com backup.js
  window.LM = {
    apiFetch,
    apiJson,
    escapeHtml,
    formatBytes,
    formatDate,
    switchTab,
    getAuthToken: () => authToken
  };

  // ==================== NAVEGAÇÃO ====================
  const MODULE_TITLES = {
    'hardware-module': 'Hardware',
    'tasks-module': 'Tarefas',
    'apps-module': 'Aplicativos',
    'backup-module': 'Backup',
    'remote-access-module': 'Acesso remoto'
  };

  window.showDesktop = function() {
    document.querySelectorAll('.view-section').forEach(el => el.classList.remove('active'));
    document.getElementById('desktop-view').classList.add('active');
  };

  window.openModule = function(moduleId) {
    document.querySelectorAll('.view-section').forEach(el => el.classList.remove('active'));
    const target = document.getElementById(moduleId);
    if (!target) return;

    target.classList.add('active');

    if (moduleId === 'tasks-module') {
      loadServices();
      loadProcesses();
    } else if (moduleId === 'apps-module') {
      loadApps();
    } else if (moduleId === 'backup-module') {
      refreshBackupModule();
    } else if (moduleId === 'remote-access-module') {
      loadRemoteAccessStatus();
    } else if (moduleId === 'hardware-module') {
      refreshHardware();
    }
  };

  window.switchTaskTab = tab => switchTab('tasks-module', 'taskTab', 'task-panel-', tab);

  // ==================== DASHBOARD ====================
  window.refreshHardware = async function() {
    try {
      updateDashboard(await apiJson('/api/status'));
    } catch (err) {
      if (err.message !== 'Não autenticado') console.error('Status:', err);
    }
  };

  // Ícone do sistema: reflete a distro instalada (Ubuntu, Fedora, openSUSE...).
  let currentDistroIcon = 'linux';

  function applyDistroBrand(os) {
    const key = os && typeof os.distroIcon === 'string' ? os.distroIcon : 'linux';
    if (!/^[a-z0-9-]{2,24}$/.test(key) || key === currentDistroIcon) return;
    currentDistroIcon = key;

    const src = `distros/${key}.svg`;
    const icon = document.getElementById('brand-icon');
    if (icon) icon.src = src;
    const favicon = document.getElementById('brand-favicon');
    if (favicon) favicon.href = src;
  }

  function updateDashboard(data) {
    if (!data || !data.os) return;

    applyDistroBrand(data.os);

    // Sem root, limpeza de disco, apps, cache, serviços e backup/SMB falham.
    const rootWarning = document.getElementById('root-warning');
    if (rootWarning) rootWarning.style.display = data.os.root === false ? 'block' : 'none';

    document.getElementById('hostname-val').textContent = data.os.hostname || 'Linux';
    document.getElementById('os-val').textContent = [data.os.distro, data.os.release].filter(Boolean).join(' ') || '—';
    document.getElementById('uptime-val').textContent = `Uptime: ${formatUptime(data.os.uptime)}`;

    const cpu = data.cpu || {};
    const load = Number(cpu.load) || 0;
    document.getElementById('cpu-brand').textContent = [cpu.manufacturer, cpu.brand].filter(Boolean).join(' ') || 'CPU';
    document.getElementById('cpu-load-val').textContent = `${load.toFixed(0)}%`;
    const cpuBar = document.getElementById('cpu-load-bar');
    cpuBar.style.width = `${load}%`;
    cpuBar.className = `progress-bar ${load > 85 ? 'red' : load > 60 ? 'yellow' : ''}`.trim();
    document.getElementById('cpu-temp').textContent = cpu.temperature ? `${cpu.temperature}°C` : 'Temp: N/A';
    document.getElementById('cpu-cores').textContent = `${cpu.physicalCores || '?'} núcleos / ${cpu.cores || '?'} threads`;
    document.getElementById('cpu-speed').textContent = cpu.speed ? `${cpu.speed} GHz` : '—';

    const coreBars = document.getElementById('core-bars');
    const cores = Array.isArray(cpu.loadPerCore) ? cpu.loadPerCore : [];
    coreBars.innerHTML = cores.length
      ? cores.map((value, index) => `
          <div class="core-bar-row">
            <span>Core ${index}</span>
            <div class="progress-bar-container"><div class="progress-bar ${value > 80 ? 'red' : value > 50 ? 'yellow' : ''}" style="width: ${value}%"></div></div>
            <span class="core-value">${value}%</span>
          </div>
        `).join('')
      : '<span class="muted">Uso por núcleo indisponível neste sistema.</span>';

    const mem = data.mem || {};
    const memPercent = Number(mem.usagePercent) || 0;
    document.getElementById('mem-usage-val').textContent = `${memPercent.toFixed(0)}%`;
    document.getElementById('mem-bar').style.width = `${memPercent}%`;
    document.getElementById('mem-used').textContent = formatBytes(mem.used);
    document.getElementById('mem-total').textContent = formatBytes(mem.total);
    document.getElementById('mem-avail').textContent = formatBytes(mem.available);
    document.getElementById('swap-usage').textContent = mem.swaptotal
      ? `${formatBytes(mem.swapused)} / ${formatBytes(mem.swaptotal)}`
      : 'Sem swap';

    const disksContainer = document.getElementById('disks-container');
    const disks = Array.isArray(data.disks) ? data.disks : [];
    if (!disks.length) {
      disksContainer.innerHTML = '<p class="muted">Nenhum disco montado.</p>';
      return;
    }

    disksContainer.innerHTML = disks.map(disk => {
      const use = Number(disk.use) || 0;
      const mount = escapeHtml(disk.mount);
      const label = escapeHtml(disk.fs || disk.mount);
      return `
        <div class="card disk-card" role="button" tabindex="0"
             data-mount="${mount}"
             onclick="openDiskModal(this.dataset.mount)"
             onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openDiskModal(this.dataset.mount)}"
             title="Analisar uso por pasta">
          <div class="card-header">
            <h2>💾 ${mount}</h2>
            <span class="badge">${escapeHtml(disk.type || '—')}</span>
          </div>
          <div class="metric-value">${use.toFixed(0)}% <span class="metric-unit">usado</span></div>
          <div class="progress-bar-container">
            <div class="progress-bar ${use > 90 ? 'red' : use > 75 ? 'yellow' : 'blue'}" style="width: ${use}%"></div>
          </div>
          <div class="disk-stats">
            <span>${formatBytes(disk.used)} usados</span>
            <span>${formatBytes(disk.available)} livres</span>
            <span>${formatBytes(disk.size)} total</span>
          </div>
          <div class="disk-device">${label}</div>
        </div>
      `;
    }).join('');
  }

  // ==================== SERVIÇOS E PROCESSOS ====================
  let allServices = [];
  let allProcesses = [];
  let serviceFilter = 'all';
  let servicesAvailable = true;

  function serviceStatusClass(state) {
    if (state === 'active') return 'active';
    if (state === 'failed') return 'failed';
    return 'inactive';
  }

  window.loadServices = async function() {
    const tbody = document.getElementById('services-tbody');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Carregando serviços...</td></tr>';

    try {
      const data = await apiJson('/api/services');
      servicesAvailable = data.available !== false;
      allServices = data.services || [];
      renderServices();
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-row error">Erro ao carregar serviços: ${escapeHtml(err.message)}</td></tr>`;
    }
  };

  window.loadProcesses = async function() {
    const tbody = document.getElementById('processes-tbody');
    if (!tbody) return;

    try {
      const data = await apiJson('/api/processes');
      allProcesses = data.processes || [];
      renderProcesses();
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-row error">Erro ao carregar processos: ${escapeHtml(err.message)}</td></tr>`;
    }
  };

  function renderServices() {
    const tbody = document.getElementById('services-tbody');
    if (!tbody) return;
    const search = (document.getElementById('services-search')?.value || '').toLowerCase();

    const filtered = allServices
      .filter(service => serviceFilter === 'all' || service.active === serviceFilter)
      .filter(service => !search
        || service.name.toLowerCase().includes(search)
        || (service.description || '').toLowerCase().includes(search))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (!filtered.length) {
      tbody.innerHTML = servicesAvailable
        ? '<tr><td colspan="4" class="empty-row">Nenhum serviço encontrado.</td></tr>'
        : '<tr><td colspan="4" class="empty-row">systemd indisponível neste ambiente (container sem systemd).</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(service => `
      <tr>
        <td><strong>${escapeHtml(service.name)}</strong></td>
        <td class="cell-muted">${escapeHtml(service.description || '—')}</td>
        <td><span class="badge-status ${serviceStatusClass(service.active)}">${escapeHtml(service.active || '—')}</span></td>
        <td>
          <div class="table-actions">
            <button class="btn ghost small" data-service="${escapeHtml(service.name)}" onclick="serviceAction(this.dataset.service, 'restart')">Reiniciar</button>
            <button class="btn danger small" data-service="${escapeHtml(service.name)}" onclick="serviceAction(this.dataset.service, 'stop')">Parar</button>
          </div>
        </td>
      </tr>
    `).join('');
  }

  function renderProcesses() {
    const tbody = document.getElementById('processes-tbody');
    if (!tbody) return;
    const search = (document.getElementById('processes-search')?.value || '').toLowerCase();

    const filtered = allProcesses
      .filter(proc => !search || String(proc.name || '').toLowerCase().includes(search) || String(proc.pid).includes(search))
      .sort((a, b) => (Number(b.cpu) - Number(a.cpu)) || (Number(b.memRss) - Number(a.memRss)) || (a.pid - b.pid))
      .slice(0, 100);

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-row">Nenhum processo encontrado.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(proc => `
      <tr>
        <td>${proc.pid}</td>
        <td class="cell-muted">${escapeHtml(proc.user || '—')}</td>
        <td><strong>${escapeHtml(proc.name)}</strong></td>
        <td>${Number(proc.cpu) ? Number(proc.cpu).toFixed(1) : '0.0'}%</td>
        <td>${formatBytes(Number(proc.memRss) * 1024)}</td>
        <td><span class="badge-status inactive">${escapeHtml(proc.state || '—')}</span></td>
        <td>
          <button class="btn danger small" data-pid="${Number(proc.pid)}" onclick="killProcess(Number(this.dataset.pid))">Finalizar</button>
        </td>
      </tr>
    `).join('');
  }

  window.filterServicesByStatus = function(status, button) {
    serviceFilter = status;
    document.querySelectorAll('#task-panel-services .filter-btn').forEach(btn => {
      btn.classList.toggle('active', btn === button);
    });
    renderServices();
  };

  window.serviceAction = async function(service, action) {
    if (!confirm(`Deseja ${action === 'stop' ? 'parar' : 'reiniciar'} o serviço ${service}?`)) return;
    try {
      const data = await apiJson('/api/service/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service, action })
      });
      alert(data.message || 'Ação concluída.');
      loadServices();
    } catch (err) {
      alert('Erro ao executar ação no serviço: ' + err.message);
    }
  };

  window.killProcess = async function(pid) {
    if (!confirm(`Finalizar o processo PID ${pid}?`)) return;
    try {
      const data = await apiJson('/api/process/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pid, signal: 'TERM' })
      });
      alert(data.message || 'Processo finalizado.');
      loadProcesses();
    } catch (err) {
      alert('Erro ao finalizar processo: ' + err.message);
    }
  };

  const servicesSearch = document.getElementById('services-search');
  if (servicesSearch) servicesSearch.addEventListener('input', renderServices);
  const processesSearch = document.getElementById('processes-search');
  if (processesSearch) processesSearch.addEventListener('input', renderProcesses);

  // Atualiza processos apenas quando a aba está aberta.
  setInterval(() => {
    const tasks = document.getElementById('tasks-module');
    const panel = document.getElementById('task-panel-processes');
    if (tasks?.classList.contains('active') && panel?.classList.contains('active')) {
      loadProcesses();
    }
  }, 5000);

  // ==================== DISCO ====================
  let currentDiskPath = '/';

  window.openDiskModal = async function(mountPoint) {
    currentDiskPath = mountPoint || '/';
    document.getElementById('disk-modal').style.display = 'flex';
    switchDiskView('explorer');
    await loadDiskPath(currentDiskPath);
  };

  window.closeDiskModal = function() {
    document.getElementById('disk-modal').style.display = 'none';
  };

  window.loadDiskPath = async function(dirPath) {
    currentDiskPath = dirPath;
    document.getElementById('disk-modal-title').textContent = `Análise: ${dirPath}`;
    const tbody = document.getElementById('disk-tbody');
    tbody.innerHTML = `<tr><td colspan="4" class="empty-row">Analisando ${escapeHtml(dirPath)}...</td></tr>`;

    try {
      const data = await apiJson(`/api/disk/scan?path=${encodeURIComponent(dirPath)}`);
      renderDiskItems(data.items || [], data.path, data.truncated, data.total);
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-row error">${escapeHtml(err.message)}</td></tr>`;
    }
  };

  window.navigateDiskParent = function() {
    const parts = currentDiskPath.split('/').filter(Boolean);
    if (!parts.length) {
      loadDiskPath('/');
      return;
    }
    parts.pop();
    loadDiskPath('/' + parts.join('/'));
  };

  function renderDiskItems(items, currentPath, truncated = false, total = items.length) {
    const tbody = document.getElementById('disk-tbody');
    const breadcrumb = document.getElementById('disk-breadcrumb');
    const notice = document.getElementById('disk-notice');

    if (notice) {
      notice.style.display = truncated ? 'block' : 'none';
      if (truncated) notice.textContent = `Mostrando os ${items.length} maiores de ${total} itens.`;
    }

    breadcrumb.innerHTML = '';
    const root = document.createElement('button');
    root.className = 'breadcrumb-item';
    root.textContent = '/';
    root.addEventListener('click', () => loadDiskPath('/'));
    breadcrumb.appendChild(root);

    let buildPath = '';
    currentPath.split('/').filter(Boolean).forEach(part => {
      buildPath += '/' + part;
      const target = buildPath;
      const separator = document.createElement('span');
      separator.className = 'breadcrumb-separator';
      separator.textContent = '/';
      breadcrumb.appendChild(separator);

      const button = document.createElement('button');
      button.className = 'breadcrumb-item';
      button.textContent = part;
      button.addEventListener('click', () => loadDiskPath(target));
      breadcrumb.appendChild(button);
    });

    if (!items.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Pasta vazia ou sem itens legíveis.</td></tr>';
      return;
    }

    tbody.innerHTML = items.map(item => {
      const size = item.sizeBytes == null ? '—' : formatBytes(item.sizeBytes);
      const kind = item.isDir ? '📁' : item.isLink ? '🔗' : '📄';
      const action = item.isDir
        ? `<button class="btn ghost small" data-path="${escapeHtml(item.path)}" onclick="loadDiskPath(this.dataset.path)">Abrir</button>`
        : '<span class="muted">—</span>';

      return `
        <tr>
          <td><span class="row-icon">${kind}</span><strong>${escapeHtml(item.name)}</strong></td>
          <td class="cell-sub">${escapeHtml(item.path)}</td>
          <td>${size}</td>
          <td>${action}</td>
        </tr>
      `;
    }).join('');
  }

  window.switchDiskView = function(view) {
    document.getElementById('btn-view-explorer').classList.toggle('active', view === 'explorer');
    document.getElementById('btn-view-suggestions').classList.toggle('active', view === 'suggestions');
    document.getElementById('disk-view-explorer').style.display = view === 'explorer' ? 'block' : 'none';
    document.getElementById('disk-view-suggestions').style.display = view === 'suggestions' ? 'block' : 'none';
    document.getElementById('disk-back-btn').style.display = view === 'explorer' ? 'inline-block' : 'none';
    if (view === 'suggestions') loadDiskSuggestions();
  };

  window.loadDiskSuggestions = async function() {
    const tbody = document.getElementById('suggestions-tbody');
    tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Calculando espaço recuperável...</td></tr>';

    try {
      const data = await apiJson('/api/disk/suggestions');
      const suggestions = data.suggestions || [];
      tbody.innerHTML = suggestions.map(item => {
        const size = item.sizeBytes == null
          ? (item.count != null ? `${item.count} item(ns)` : '—')
          : formatBytes(item.sizeBytes);
        return `
          <tr>
            <td><strong>${escapeHtml(item.title)}</strong></td>
            <td class="cell-muted">${escapeHtml(item.description)}</td>
            <td>${size}</td>
            <td>
              <button class="btn ghost small" data-target="${escapeHtml(item.id)}" onclick="executeDiskCleanup(this.dataset.target)"
                ${item.canClean ? '' : 'disabled'}>Limpar</button>
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-row error">Erro: ${escapeHtml(err.message)}</td></tr>`;
    }
  };

  window.executeDiskCleanup = async function(target) {
    if (!confirm(`Executar a limpeza segura de "${target}"?`)) return;
    try {
      const data = await apiJson('/api/disk/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target })
      });
      const details = (data.results || []).map(result => `${result.ok ? '✓' : '✗'} ${result.label}: ${result.detail}`);
      alert([data.message, ...details].filter(Boolean).join('\n'));
      loadDiskSuggestions();
      refreshHardware();
    } catch (err) {
      alert('Erro na limpeza: ' + err.message);
    }
  };

  window.clearRamCache = async function() {
    if (!confirm('Limpar o cache do kernel (PageCache, dentries e inodes)? Aplicativos em execução não são afetados.')) return;
    try {
      const data = await apiJson('/api/memory/clear-cache', { method: 'POST' });
      alert(data.message);
      await refreshHardware();
    } catch (err) {
      alert('Erro: ' + err.message);
    }
  };

  // ==================== APLICATIVOS ====================
  let allApps = [];
  let appsAvailable = true;
  let appsError = '';

  window.loadApps = async function() {
    const tbody = document.getElementById('apps-tbody');
    tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Carregando aplicativos...</td></tr>';

    try {
      const data = await apiJson('/api/apps');
      appsAvailable = data.available !== false;
      appsError = data.error || '';
      allApps = data.apps || [];
      document.getElementById('apps-count').textContent = appsAvailable
        ? `${allApps.length} pacote(s)`
        : 'nenhum gerenciador de pacotes';
      renderApps();
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-row error">Erro: ${escapeHtml(err.message)}</td></tr>`;
    }
  };

  function renderApps() {
    const tbody = document.getElementById('apps-tbody');
    const search = (document.getElementById('apps-search')?.value || '').toLowerCase();
    const filtered = allApps.filter(app => !search || app.name.toLowerCase().includes(search));

    if (!filtered.length) {
      const message = !appsAvailable
        ? 'Nenhum gerenciador de pacotes (snap, dpkg, rpm, pacman ou apk) encontrado neste servidor.'
        : (appsError || 'Nenhum pacote encontrado.');
      tbody.innerHTML = `<tr><td colspan="4" class="empty-row">${escapeHtml(message)}</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map(app => `
      <tr>
        <td>
          <strong>${escapeHtml(app.name)}</strong>
          ${app.notes ? `<div class="cell-sub">${escapeHtml(app.notes)}</div>` : ''}
        </td>
        <td class="cell-muted">${escapeHtml(app.version || '—')}</td>
        <td class="cell-muted">${escapeHtml(app.publisher || app.manager || '—')}</td>
        <td>
          ${app.protected
            ? '<span class="cell-muted" title="systemd, glibc, sudo ou kernel: necessário para o sistema">Essencial</span>'
            : `<button class="btn danger small" data-name="${escapeHtml(app.name)}" data-manager="${escapeHtml(app.manager || '')}" onclick="removeApp(this.dataset.name, this.dataset.manager)">Remover</button>`}
        </td>
      </tr>
    `).join('');
  }

  const appsSearch = document.getElementById('apps-search');
  if (appsSearch) appsSearch.addEventListener('input', renderApps);

  window.removeApp = async function(name, manager) {
    const origin = manager ? ` (${manager})` : '';
    if (!confirm(`Remover o pacote "${name}"${origin}? Serviços que dependem dele podem parar.`)) return;
    try {
      const data = await apiJson('/api/apps/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, manager })
      });
      alert(data.message);
      loadApps();
    } catch (err) {
      alert('Erro ao remover: ' + err.message);
    }
  };

  // ==================== ACESSO REMOTO ====================
  const REMOTE_LABELS = {
    ssh: 'SSH',
    xrdp: 'XRDP',
    vnc: 'VNC (x11vnc)',
    novnc: 'noVNC (websockify)'
  };

  window.loadRemoteAccessStatus = async function() {
    const tbody = document.getElementById('remote-services-tbody');
    tbody.innerHTML = '<tr><td colspan="3" class="empty-row">Verificando serviços...</td></tr>';

    try {
      const data = await apiJson('/api/remote-access/status');
      renderRemoteServices(data.services || {});
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="3" class="empty-row error">Erro: ${escapeHtml(err.message)}</td></tr>`;
    }
  };

  function renderRemoteServices(services) {
    const tbody = document.getElementById('remote-services-tbody');
    const rows = Object.keys(REMOTE_LABELS).map(key => {
      const service = services[key] || {};
      let badge = 'inactive';
      let label = 'Desconhecido';
      if (service.running) {
        badge = 'active';
        label = 'Rodando';
      } else if (service.installed) {
        badge = 'inactive';
        label = service.state === 'failed' ? 'Falhou' : 'Parado';
        if (service.state === 'failed') badge = 'failed';
      } else {
        label = 'Não instalado';
      }

      const actions = service.installed === false
        ? '<span class="muted">Não instalado</span>'
        : [['start', 'Iniciar'], ['restart', 'Reiniciar'], ['stop', 'Parar']]
          .map(([action, text]) => `<button class="btn ghost small" data-service="${key}" data-action="${action}"
              onclick="controlRemoteService(this.dataset.service, this.dataset.action)">${text}</button>`)
          .join('');

      return `
        <tr>
          <td><strong>${REMOTE_LABELS[key]}</strong></td>
          <td><span class="badge-status ${badge}">${label}</span></td>
          <td><div class="table-actions">${actions}</div></td>
        </tr>
      `;
    });

    tbody.innerHTML = rows.join('');
  }

  window.controlRemoteService = async function(service, action) {
    if (!confirm(`Deseja ${action === 'stop' ? 'parar' : action === 'start' ? 'iniciar' : 'reiniciar'} ${REMOTE_LABELS[service] || service}?`)) return;
    try {
      const data = await apiJson(`/api/remote-access/${service}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action })
      });
      alert(data.message || 'Ação concluída.');
      loadRemoteAccessStatus();
    } catch (err) {
      alert('Erro: ' + err.message);
    }
  };

  window.switchRemoteTab = tab => switchTab('remote-access-module', 'remoteTab', 'remote-tab-', tab);

  window.loadVNC = function() {
    const url = document.getElementById('vnc-url').value.trim();
    const iframe = document.getElementById('vnc-iframe');
    const placeholder = document.getElementById('vnc-placeholder');

    if (!url) {
      alert('Informe a URL do noVNC.');
      return;
    }

    iframe.src = url;
    iframe.classList.add('visible');
    placeholder.style.display = 'none';
  };

  window.openVNCTab = function() {
    const url = document.getElementById('vnc-url').value.trim();
    window.open(url || 'http://localhost:6080/vnc.html', '_blank', 'noopener');
  };

  function fillConnectionInfo() {
    const host = window.location.hostname || 'localhost';
    const protocol = window.location.protocol === 'https:' ? 'https:' : 'http:';
    document.getElementById('conn-ssh').textContent = `ssh <usuario>@${host}`;
    document.getElementById('conn-xrdp').textContent = `${host}:3389`;
    document.getElementById('conn-vnc').textContent = `${host}:5900`;
    document.getElementById('conn-novnc').textContent = `${protocol}//${host}:6080/vnc.html`;
  }

  // ==================== BOOT ====================
  initAuth();
  document.getElementById('auth-token-input')?.addEventListener('keydown', event => {
    if (event.key === 'Enter') submitAuthToken();
  });
});
