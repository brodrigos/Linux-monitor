/* Personalização do painel.
   A cor de destaque vale para todos os módulos; o fundo aparece apenas no desktop. */
(() => {
  const STORAGE_KEY = 'linux-monitor-theme';
  const MAX_FILE_BYTES = 8 * 1024 * 1024;

  const ACCENTS = [
    { id: 'cyan', label: 'Ciano', color: '#06b6d4', rgb: '6, 182, 212' },
    { id: 'blue', label: 'Azul', color: '#3b82f6', rgb: '59, 130, 246' },
    { id: 'green', label: 'Verde', color: '#10b981', rgb: '16, 185, 129' },
    { id: 'purple', label: 'Violeta', color: '#8b5cf6', rgb: '139, 92, 246' },
    { id: 'amber', label: 'Âmbar', color: '#f59e0b', rgb: '245, 158, 11' },
    { id: 'pink', label: 'Rosa', color: '#ec4899', rgb: '236, 72, 153' }
  ];

  const BACKGROUNDS = [
    { id: 'aurora', label: 'Aurora animada', kind: 'animated', preview: 'preview-aurora' },
    { id: 'fluxo', label: 'Fluxo animado', kind: 'animated', preview: 'preview-fluxo' },
    { id: 'montanhas', label: 'Montanhas', kind: 'image', src: 'backgrounds/montanhas.jpg' },
    { id: 'abstrato', label: 'Abstrato', kind: 'image', src: 'backgrounds/abstrato.jpg' },
    { id: 'cidade', label: 'Cidade', kind: 'image', src: 'backgrounds/cidade.jpg' }
  ];

  const DEFAULT_THEME = { accent: 'cyan', background: 'aurora', customImage: '' };

  let theme = loadTheme();

  function loadTheme() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (stored && typeof stored === 'object') return { ...DEFAULT_THEME, ...stored };
    } catch {
      /* valor inválido: volta ao padrão */
    }
    return { ...DEFAULT_THEME };
  }

  function saveTheme() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(theme));
      return true;
    } catch {
      return false;
    }
  }

  function applyTheme() {
    const accent = ACCENTS.find(item => item.id === theme.accent) || ACCENTS[0];
    const root = document.documentElement;
    root.style.setProperty('--accent-cyan', accent.color);
    root.style.setProperty('--accent-rgb', accent.rgb);

    const backdrop = document.getElementById('desktop-backdrop');
    if (!backdrop) return;

    const chosen = theme.background === 'custom'
      ? { kind: 'custom' }
      : BACKGROUNDS.find(item => item.id === theme.background) || BACKGROUNDS[0];

    backdrop.className = 'desktop-backdrop';
    backdrop.style.backgroundImage = '';

    if (chosen.kind === 'custom' && theme.customImage) {
      backdrop.classList.add('has-image');
      backdrop.style.backgroundImage = `url("${theme.customImage}")`;
    } else if (chosen.kind === 'image') {
      backdrop.classList.add('has-image');
      backdrop.style.backgroundImage = `url("${chosen.src}")`;
    } else {
      backdrop.classList.add(`bg-${chosen.id || 'aurora'}`);
    }
  }

  function renderThemeControls() {
    const swatches = document.getElementById('theme-swatches');
    if (swatches) {
      swatches.innerHTML = ACCENTS.map(accent => `
        <button type="button" class="theme-swatch ${theme.accent === accent.id ? 'active' : ''}"
                style="--swatch: ${accent.color}"
                title="${accent.label}" aria-label="${accent.label}"
                onclick="selectAccent('${accent.id}')"></button>
      `).join('');
    }

    const list = document.getElementById('theme-backgrounds');
    if (list) {
      const cards = BACKGROUNDS.map(background => {
        const preview = background.kind === 'image'
          ? `<img src="${background.src}" alt="">`
          : `<span class="anim-preview ${background.preview}"></span>`;
        return `
          <button type="button" class="theme-bg-card ${theme.background === background.id ? 'active' : ''}"
                  onclick="selectBackground('${background.id}')">
            <span class="theme-bg-preview">${preview}</span>
            <span class="theme-bg-label">${background.label}</span>
          </button>
        `;
      });

      if (theme.customImage) {
        cards.push(`
          <button type="button" class="theme-bg-card ${theme.background === 'custom' ? 'active' : ''}"
                  onclick="selectBackground('custom')">
            <span class="theme-bg-preview"><img src="${theme.customImage}" alt=""></span>
            <span class="theme-bg-label">Sua imagem</span>
          </button>
        `);
      }

      list.innerHTML = cards.join('');
    }

    const hint = document.getElementById('theme-upload-hint');
    if (hint) {
      hint.textContent = theme.customImage
        ? 'Imagem enviada. Envie outra para substituir.'
        : 'JPG, PNG ou WebP até 8 MB';
    }
  }

  window.openThemeModal = function () {
    renderThemeControls();
    const modal = document.getElementById('theme-modal');
    if (modal) modal.style.display = 'flex';
  };

  window.closeThemeModal = function () {
    const modal = document.getElementById('theme-modal');
    if (modal) modal.style.display = 'none';
  };

  window.selectAccent = function (id) {
    if (!ACCENTS.some(accent => accent.id === id)) return;
    theme.accent = id;
    saveTheme();
    applyTheme();
    renderThemeControls();
  };

  window.selectBackground = function (id) {
    if (id === 'custom' && !theme.customImage) return;
    theme.background = id;
    saveTheme();
    applyTheme();
    renderThemeControls();
  };

  window.resetTheme = function () {
    theme = { ...DEFAULT_THEME };
    saveTheme();
    applyTheme();
    renderThemeControls();
  };

  function loadImageFile(file) {
    return new Promise((resolve, reject) => {
      if (!file.type || !file.type.startsWith('image/')) {
        reject(new Error('O arquivo escolhido não é uma imagem.'));
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        reject(new Error('Imagem muito grande (máximo de 8 MB).'));
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
        image.src = reader.result;
      };
      reader.onerror = () => reject(new Error('Falha ao abrir o arquivo.'));
      reader.readAsDataURL(file);
    });
  }

  function resizeToDataUrl(image, maxWidth, quality) {
    const scale = Math.min(1, maxWidth / (image.naturalWidth || maxWidth));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((image.naturalWidth || maxWidth) * scale));
    canvas.height = Math.max(1, Math.round((image.naturalHeight || maxWidth) * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#0b1220';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  }

  async function handleUpload(file) {
    const hint = document.getElementById('theme-upload-hint');
    const setHint = text => { if (hint) hint.textContent = text; };
    const previous = { ...theme };

    try {
      setHint('Processando imagem...');
      const image = await loadImageFile(file);

      const attempts = [
        { width: 1600, quality: 0.82 },
        { width: 1280, quality: 0.7 },
        { width: 1024, quality: 0.6 }
      ];

      let saved = false;
      for (const attempt of attempts) {
        theme.customImage = resizeToDataUrl(image, attempt.width, attempt.quality);
        theme.background = 'custom';
        if (saveTheme()) {
          saved = true;
          break;
        }
      }

      if (!saved) {
        theme = previous;
        saveTheme();
        applyTheme();
        renderThemeControls();
        setHint('Sem espaço no navegador para essa imagem. Tente um arquivo menor.');
        return;
      }

      applyTheme();
      renderThemeControls();
      setHint('Imagem aplicada ao desktop.');
    } catch (error) {
      theme = previous;
      applyTheme();
      renderThemeControls();
      setHint(error.message || 'Não foi possível usar essa imagem.');
    }
  }

  applyTheme();

  document.addEventListener('DOMContentLoaded', () => {
    applyTheme();
    renderThemeControls();

    const input = document.getElementById('theme-upload-input');
    if (input) {
      input.addEventListener('change', event => {
        const file = event.target.files && event.target.files[0];
        event.target.value = '';
        if (file) handleUpload(file);
      });
    }

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeThemeModal();
    });
  });
})();
