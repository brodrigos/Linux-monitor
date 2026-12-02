/* Módulo Backup — depende dos helpers expostos por app.js em window.LM. */
(() => {
  const $ = id => document.getElementById(id);
  const api = (...args) => window.LM.apiJson(...args);
  const escape = value => window.LM.escapeHtml(value);
  const formatDate = value => window.LM.formatDate(value);

  let destinationsCache = [];
  let schedulesCache = [];
  let sharesCache = [];
  let selectedDestination = '';

  const STATUS_LABELS = {
    success: 'Sucesso',
    failed: 'Falha',
    cancelled: 'Cancelado',
    interrupted: 'Interrompido'
  };

  function statusLabel(status) {
    return STATUS_LABELS[status] || status || '—';
  }

  function statusClass(status) {
    if (status === 'success') return 'active';
    if (status === 'cancelled' || status === 'interrupted') return 'inactive';
    return 'failed';
  }

  window.switchBackupTab = tab => window.LM.switchTab('backup-module', 'backupTab', 'backup-tab-', tab);

  window.refreshBackupModule = async () => {
    await loadDestinations();
    loadBackupList();
    loadBackupStatus();
    loadSchedules();
    loadSmbShares();
  };

  window.onDestinationChange = () => {
    selectedDestination = $('backup-destination')?.value || '';
    loadBackupList();
  };

  async function loadDestinations() {
    try {
      const data = await api('/api/backup/destinations');
      destinationsCache = data.destinations || [];

      if (!selectedDestination || !destinationsCache.some(dest => dest.path === selectedDestination)) {
        selectedDestination = destinationsCache[0]?.path || '';
      }

      const mainSelect = $('backup-destination');
      if (mainSelect) {
        mainSelect.innerHTML = destinationsCache.length
          ? destinationsCache.map(dest => `<option value="${escape(dest.path)}">${escape(dest.label)}</option>`).join('')
          : '<option value="">Nenhum destino disponível</option>';
        mainSelect.value = selectedDestination;
      }

      const scheduleSelect = $('sched-destination');
      if (scheduleSelect) {
        const previous = scheduleSelect.value;
        scheduleSelect.innerHTML = mainSelect ? mainSelect.innerHTML : '';
        scheduleSelect.value = destinationsCache.some(dest => dest.path === previous) ? previous : selectedDestination;
      }
    } catch (err) {
      console.error('Destinos de backup:', err);
    }
  }

  window.loadDestinations = loadDestinations;

  window.loadBackupList = async () => {
    const tbody = $('backup-tbody');
    if (!tbody) return;

    if (!selectedDestination) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Nenhum destino de backup disponível.</td></tr>';
      return;
    }

    tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Carregando backups do destino...</td></tr>';
    try {
      const data = await api(`/api/backup/list?destination=${encodeURIComponent(selectedDestination)}`);
      if (!data.backups.length) {
        tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Nenhum backup encontrado neste destino.</td></tr>';
        return;
      }

      tbody.innerHTML = data.backups.map(backup => `
        <tr>
          <td><strong>${escape(backup.name)}</strong></td>
          <td>${escape(backup.sizeFormatted)}</td>
          <td class="cell-muted">${formatDate(backup.created)}</td>
          <td>
            <div class="table-actions">
              <a class="btn ghost small" href="/api/backup/backups/${encodeURIComponent(backup.name)}?destination=${encodeURIComponent(selectedDestination)}&token=${encodeURIComponent(window.LM.getAuthToken())}">Download</a>
              <button class="btn danger small" data-name="${escape(backup.name)}" onclick="deleteBackup(this.dataset.name)">Excluir</button>
            </div>
          </td>
        </tr>
      `).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-row error">Erro ao listar backups: ${escape(err.message)}</td></tr>`;
    }
  };

  function renderBackupHistory(history) {
    const tbody = $('backup-history-tbody');
    if (!tbody) return;

    if (!history || history.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Nenhuma execução registrada.</td></tr>';
      return;
    }

    tbody.innerHTML = history.map(entry => `
      <tr>
        <td><span class="badge-status ${statusClass(entry.status)}">${escape(statusLabel(entry.status))}</span></td>
        <td title="${entry.checksum ? `SHA-256: ${escape(entry.checksum)}` : ''}">${entry.name ? escape(entry.name) : '—'}</td>
        <td>${entry.sizeFormatted || '—'}</td>
        <td class="cell-muted">${formatDate(entry.finishedAt)}</td>
      </tr>
    `).join('');
  }

  function renderBackupStatus(data) {
    const container = $('backup-progress-container');
    const startBtn = $('btn-start-backup');
    const cancelBtn = $('btn-cancel-backup');
    if (!container || !startBtn || !cancelBtn) return;

    if (data.running) {
      const percent = data.percent == null ? 0 : data.percent;
      const action = data.phase === 'verifying' ? 'Verificando integridade' : 'Compactando sistema';

      container.style.display = 'block';
      startBtn.style.display = 'none';
      cancelBtn.style.display = 'inline-block';
      $('backup-status-text').textContent = data.percent == null ? `${action}...` : `${action}... ${percent}%`;
      $('backup-rate-text').textContent = `${data.rateFormatted} · ${data.elapsedFormatted}`;
      $('backup-progress-bar').style.width = `${percent}%`;
      $('backup-size-text').textContent = data.totalSize
        ? `${data.sizeFormatted} de ${data.totalSizeFormatted}`
        : `Tamanho atual: ${data.sizeFormatted}`;
      $('backup-elapsed-text').textContent = `Tempo: ${data.elapsedFormatted}`;
      $('backup-file-text').textContent = data.name || '—';
    } else {
      const wasRunning = container.style.display === 'block';
      container.style.display = 'none';
      startBtn.style.display = 'inline-block';
      cancelBtn.style.display = 'none';

      if (wasRunning) {
        loadBackupList();
        loadSchedules();
      }
    }

    renderBackupHistory(data.history);

    const resultBox = $('backup-last-result');
    const last = data.lastResult;
    if (!resultBox) return;
    if (!last) {
      resultBox.style.display = 'none';
      return;
    }

    const ok = last.status === 'success';
    resultBox.className = `status-line ${ok ? 'ok' : 'error'}`;
    resultBox.style.display = 'block';
    resultBox.innerHTML = ok
      ? `✅ Último backup: <strong>${escape(last.sizeFormatted || '—')}</strong> em ${formatDate(last.finishedAt)} · checksum verificado`
      : `⚠️ Última execução <strong>${escape(statusLabel(last.status))}</strong>: ${escape(last.error || 'sem detalhes')}`;
  }

  window.loadBackupStatus = async () => {
    const moduleEl = $('backup-module');
    if (moduleEl && !moduleEl.classList.contains('active')) return;

    try {
      renderBackupStatus(await api('/api/backup/status'));
    } catch (err) {
      if (err.message !== 'Não autenticado') console.error('Status do backup:', err);
    }
  };

  window.triggerManualBackup = async () => {
    if (!selectedDestination) {
      alert('Nenhum destino de backup disponível.');
      return;
    }
    if (!confirm(`Iniciar backup para ${selectedDestination}?`)) return;

    try {
      const data = await api('/api/backup/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destination: selectedDestination })
      });

      renderBackupStatus(data);
    } catch (err) {
      if (err.message !== 'Não autenticado') alert('Não foi possível iniciar o backup:\n\n' + err.message);
    }
  };

  window.cancelManualBackup = async () => {
    if (!confirm('Cancelar o backup em andamento? O arquivo parcial será removido.')) return;

    try {
      await api('/api/backup/cancel', { method: 'POST' });
      window.loadBackupStatus();
    } catch (err) {
      if (err.message !== 'Não autenticado') alert('Não foi possível cancelar: ' + err.message);
    }
  };

  window.deleteBackup = async name => {
    if (!confirm(`Excluir o backup "${name}"? Esta ação não pode ser desfeita.`)) return;

    try {
      await api(
        `/api/backup/backups/${encodeURIComponent(name)}?destination=${encodeURIComponent(selectedDestination)}`,
        { method: 'DELETE' }
      );
      window.loadBackupList();
    } catch (err) {
      if (err.message !== 'Não autenticado') alert('Erro ao excluir backup: ' + err.message);
    }
  };

  // --- Agendamentos ---
  const DOW_LABELS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

  function describeCron(expression) {
    const parts = String(expression || '').trim().split(/\s+/);
    if (parts.length < 5) return expression || '—';

    const [minute, hour, , , dow] = parts;
    const day = dow === '*' ? 'Todo dia' : (DOW_LABELS[Number.parseInt(dow, 10)] || '?');
    return `${day} às ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }

  function setSelectValue(select, value) {
    if (!select) return;
    if (!Array.from(select.options).some(option => option.value === String(value))) {
      const option = document.createElement('option');
      option.value = String(value);
      option.textContent = String(value);
      select.appendChild(option);
    }
    select.value = String(value);
  }

  window.loadSchedules = async () => {
    const tbody = $('schedules-tbody');
    if (!tbody) return;

    try {
      const data = await api('/api/backup/schedule');
      schedulesCache = data.schedules || [];

      if (!schedulesCache.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="empty-row">Nenhum agendamento configurado.</td></tr>';
        return;
      }

      tbody.innerHTML = schedulesCache.map(schedule => `
        <tr>
          <td>
            <strong>${escape(schedule.name)}</strong>
            <div class="cell-sub">${escape(schedule.destination || 'destino padrão')}</div>
          </td>
          <td>${escape(describeCron(schedule.cronExpression))}</td>
          <td><span class="badge-status ${schedule.enabled ? 'active' : 'inactive'}">${schedule.enabled ? 'Ativo' : 'Pausado'}</span></td>
          <td>
            ${formatDate(schedule.lastRun)}
            <div class="cell-sub">${schedule.lastStatus ? escape(schedule.lastStatus) : 'nunca executado'}</div>
          </td>
          <td>
            <div class="table-actions">
              <button class="btn ghost small" onclick="toggleSchedule('${schedule.id}')">${schedule.enabled ? 'Pausar' : 'Ativar'}</button>
              <button class="btn ghost small" onclick="editSchedule('${schedule.id}')">Editar</button>
              <button class="btn danger small" onclick="deleteSchedule('${schedule.id}')">Excluir</button>
            </div>
          </td>
        </tr>
      `).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-row error">Erro: ${escape(err.message)}</td></tr>`;
    }
  };

  window.saveSchedule = async () => {
    const id = $('sched-id').value;
    const name = $('sched-name').value.trim();
    const destination = $('sched-destination').value || selectedDestination;

    if (!name) {
      alert('Informe um nome para o agendamento.');
      return;
    }

    try {
      await api(id ? `/api/backup/schedule/${id}` : '/api/backup/schedule', {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          cronExpression: `${$('sched-minute').value} ${$('sched-hour').value} * * ${$('sched-dow').value}`,
          destination,
          enabled: true
        })
      });

      window.closeScheduleModal();
      window.loadSchedules();
    } catch (err) {
      if (err.message !== 'Não autenticado') alert('Erro ao salvar agendamento: ' + err.message);
    }
  };

  window.editSchedule = id => window.openScheduleModal(id);

  window.openScheduleModal = id => {
    const schedule = id ? schedulesCache.find(item => item.id === id) : null;
    $('schedule-modal-title').textContent = schedule ? 'Editar agendamento' : 'Novo agendamento';
    $('sched-id').value = schedule ? schedule.id : '';
    $('sched-name').value = schedule ? schedule.name : '';

    if (schedule) {
      const parts = String(schedule.cronExpression || '').trim().split(/\s+/);
      if (parts.length >= 5) {
        setSelectValue($('sched-minute'), parts[0]);
        setSelectValue($('sched-hour'), parts[1]);
        setSelectValue($('sched-dow'), parts[4]);
      }
    } else {
      setSelectValue($('sched-dow'), '*');
      setSelectValue($('sched-hour'), '3');
      setSelectValue($('sched-minute'), '0');
    }

    setSelectValue($('sched-destination'), (schedule && schedule.destination) || selectedDestination);
    $('schedule-modal').style.display = 'flex';
  };

  window.closeScheduleModal = () => {
    $('schedule-modal').style.display = 'none';
  };

  window.toggleSchedule = async id => {
    try {
      await api(`/api/backup/schedule/${id}/toggle`, { method: 'POST' });
      window.loadSchedules();
    } catch (err) {
      if (err.message !== 'Não autenticado') alert('Erro ao alternar agendamento: ' + err.message);
    }
  };

  window.deleteSchedule = async id => {
    if (!confirm('Excluir este agendamento?')) return;

    try {
      await api(`/api/backup/schedule/${id}`, { method: 'DELETE' });
      window.loadSchedules();
    } catch (err) {
      if (err.message !== 'Não autenticado') alert('Erro ao excluir agendamento: ' + err.message);
    }
  };

  // --- Compartilhamentos SMB ---
  window.loadSmbShares = async () => {
    const tbody = $('smb-shares-tbody');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Carregando compartilhamentos...</td></tr>';

    try {
      const data = await api('/api/backup/shares');
      sharesCache = data.shares || [];

      if (!sharesCache.length) {
        const hint = data.cifsAvailable === false
          ? 'Nenhum compartilhamento. Instale <code>cifs-utils</code> no servidor para montar shares.'
          : 'Nenhum compartilhamento configurado.';
        tbody.innerHTML = `<tr><td colspan="4" class="empty-row">${hint}</td></tr>`;
        return;
      }

      tbody.innerHTML = sharesCache.map(share => `
        <tr>
          <td>
            <strong>${escape(share.name)}</strong>
            <div class="cell-sub">\\\\${escape(share.server)}\\${escape(share.share)} · ${escape(share.username)}</div>
          </td>
          <td><code>${escape(share.mountpoint)}</code></td>
          <td><span class="badge-status ${share.mounted ? 'active' : 'inactive'}">${share.mounted ? 'Montado' : 'Desmontado'}</span></td>
          <td>
            <div class="table-actions">
              <button class="btn ghost small" onclick="toggleSmbMount('${share.id}', ${share.mounted ? 'true' : 'false'})">${share.mounted ? 'Desmontar' : 'Montar'}</button>
              <button class="btn ghost small" onclick="openSmbModal('${share.id}')">Editar</button>
              <button class="btn danger small" onclick="deleteSmbShare('${share.id}')">Excluir</button>
            </div>
          </td>
        </tr>
      `).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="4" class="empty-row error">Erro ao listar compartilhamentos: ${escape(err.message)}</td></tr>`;
    }
  };

  window.openSmbModal = id => {
    const share = id ? sharesCache.find(item => item.id === id) : null;
    $('smb-modal-title').textContent = share ? 'Editar compartilhamento SMB' : 'Novo compartilhamento SMB';
    $('smb-id').value = share ? share.id : '';

    ['name', 'server', 'share', 'username', 'domain', 'mountpoint'].forEach(field => {
      $(`smb-${field}`).value = share ? (share[field] || '') : '';
    });

    const passwordInput = $('smb-password');
    passwordInput.value = '';
    passwordInput.placeholder = share ? 'Em branco = manter a senha' : 'Senha (opcional)';

    $('smb-mount-now').checked = share ? !!share.mounted : true;
    $('smb-auto-mount').checked = share ? share.autoMount !== false : true;
    $('smb-modal').style.display = 'flex';
  };

  window.closeSmbModal = () => {
    $('smb-modal').style.display = 'none';
  };

  window.saveSmbShare = async () => {
    const id = $('smb-id').value;
    const payload = {
      name: $('smb-name').value.trim(),
      server: $('smb-server').value.trim(),
      share: $('smb-share').value.trim(),
      username: $('smb-username').value.trim(),
      password: $('smb-password').value,
      domain: $('smb-domain').value.trim(),
      mountpoint: $('smb-mountpoint').value.trim(),
      mountNow: $('smb-mount-now').checked,
      autoMount: $('smb-auto-mount').checked
    };

    if (!payload.name || !payload.server || !payload.share || !payload.username) {
      alert('Preencha os campos obrigatórios: nome, servidor, compartilhamento e usuário.');
      return;
    }

    try {
      const data = await api(id ? `/api/backup/shares/${id}` : '/api/backup/shares', {
        method: id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      window.closeSmbModal();
      window.loadSmbShares();
      window.loadDestinations();

      const problems = [data.unmountError, data.mountError].filter(Boolean);
      if (problems.length) {
        alert('Compartilhamento salvo, mas houve erro na montagem:\n\n' + problems.join('\n'));
      }
    } catch (err) {
      if (err.message !== 'Não autenticado') alert('Erro ao salvar compartilhamento: ' + err.message);
    }
  };

  window.toggleSmbMount = async (id, isMounted) => {
    try {
      await api(`/api/backup/shares/${id}/${isMounted ? 'unmount' : 'mount'}`, { method: 'POST' });
      window.loadSmbShares();
      window.loadDestinations();
    } catch (err) {
      if (err.message !== 'Não autenticado') {
        alert((isMounted ? 'Erro ao desmontar: ' : 'Erro ao montar: ') + err.message);
      }
    }
  };

  window.deleteSmbShare = async id => {
    const share = sharesCache.find(item => item.id === id);
    if (!confirm(`Excluir o compartilhamento "${share ? share.name : 'selecionado'}"? Ele será desmontado antes de ser removido.`)) return;

    try {
      const data = await api(`/api/backup/shares/${id}`, { method: 'DELETE' });
      window.loadSmbShares();
      window.loadDestinations();
      if (data.unmountError) {
        alert('Compartilhamento removido, mas houve erro ao desmontar:\n\n' + data.unmountError);
      }
    } catch (err) {
      if (err.message !== 'Não autenticado') alert('Erro ao excluir compartilhamento: ' + err.message);
    }
  };

  // Um único polling; loadBackupStatus ignora quando o módulo está fechado.
  setInterval(window.loadBackupStatus, 3000);
})();
