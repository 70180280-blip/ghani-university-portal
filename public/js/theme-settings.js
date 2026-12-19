/**
 * Ghani University Hub Portal - SAP Fiori Appearance & Theme Settings
 * Provides Settings -> Appearance modal with 8 SAP Fiori themes across both Student & Admin portals.
 */
(function () {
  const STORAGE_KEY = 'gu_sap_theme';

  const SAP_THEMES = [
    {
      id: 'belize',
      name: 'SAP Belize',
      mode: 'light',
      swatch: 'linear-gradient(135deg, #dce9f5 0%, #9dc1e2 100%)',
      border: '#93b6d8'
    },
    {
      id: 'belize-deep',
      name: 'SAP Belize Deep',
      mode: 'dark',
      swatch: 'linear-gradient(135deg, #5e89ab 0%, #1c354c 100%)',
      border: '#4e7799'
    },
    {
      id: 'hc-black',
      name: 'SAP High Contrast Black (SAP Belize)',
      mode: 'dark',
      swatch: '#000000',
      border: '#525252'
    },
    {
      id: 'hc-white',
      name: 'SAP High Contrast White (SAP Belize)',
      mode: 'light',
      swatch: '#ffffff',
      border: '#111111'
    },
    {
      id: 'horizon-hc',
      name: 'SAP Horizon High Contrast',
      mode: 'dark',
      swatch: 'linear-gradient(135deg, #000000 50%, #ffffff 50%)',
      border: '#525252'
    },
    {
      id: 'quartz-hc',
      name: 'SAP Quartz High Contrast',
      mode: 'dark',
      swatch: 'linear-gradient(135deg, #000000 50%, #ffffff 50%)',
      border: '#525252'
    },
    {
      id: 'horizon',
      name: 'SAP Horizon',
      mode: 'light',
      swatch: 'linear-gradient(135deg, #1b2d42 50%, #e8f1fb 50%)',
      border: '#64748b'
    },
    {
      id: 'quartz',
      name: 'SAP Quartz',
      mode: 'light',
      swatch: 'linear-gradient(135deg, #354a5f 50%, #f2f4f7 50%)',
      border: '#64748b'
    }
  ];

  function getSavedTheme() {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && SAP_THEMES.some((t) => t.id === saved)) return saved;
    const legacy = localStorage.getItem('gtiu_theme') || 'dark';
    return legacy === 'light' ? 'hc-white' : 'hc-black';
  }

  function applyTheme(themeId) {
    const theme = SAP_THEMES.find((t) => t.id === themeId) || SAP_THEMES[2];
    localStorage.setItem(STORAGE_KEY, theme.id);
    localStorage.setItem('gtiu_theme', theme.mode);

    const root = document.documentElement;
    root.setAttribute('data-sap-theme', theme.id);
    if (theme.mode === 'light') {
      root.classList.remove('dark');
      root.classList.add('light');
    } else {
      root.classList.remove('light');
      root.classList.add('dark');
    }

    const labelEl = document.getElementById('theme-label');
    if (labelEl) {
      labelEl.textContent = theme.mode === 'light' ? 'Light' : 'Dark';
    }
  }

  function ensureSettingsModal() {
    if (document.getElementById('gu-settings-modal')) return;
    const wrapper = document.createElement('div');
    wrapper.id = 'gu-settings-modal';
    wrapper.className = 'hidden fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4';
    wrapper.innerHTML = `
      <div class="w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div class="px-5 py-3.5 border-b border-slate-700 flex items-center justify-between">
          <h3 class="text-sm font-bold text-white flex items-center gap-2">
            <span>Settings</span>
          </h3>
          <button type="button" onclick="window.closeAppearanceSettings()" class="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="flex flex-1 min-h-0 overflow-hidden">
          <div class="w-36 sm:w-44 border-r border-slate-700/80 p-3 space-y-1 bg-slate-950/40 shrink-0">
            <div class="px-3 py-2 rounded-lg bg-[#0a6ed1]/20 text-[#58a6ff] font-semibold text-xs border border-[#0a6ed1]/40">
              Appearance
            </div>
          </div>
          <div class="flex-1 p-4 overflow-y-auto space-y-2" id="gu-theme-list"></div>
        </div>
      </div>
    `;
    wrapper.addEventListener('click', (e) => {
      if (e.target === wrapper) window.closeAppearanceSettings();
    });
    document.body.appendChild(wrapper);
  }

  function renderThemeList() {
    const listEl = document.getElementById('gu-theme-list');
    if (!listEl) return;
    const activeId = getSavedTheme();

    listEl.innerHTML = SAP_THEMES.map((t) => {
      const isActive = t.id === activeId;
      return `
        <button
          type="button"
          onclick="window.selectSapTheme('${t.id}')"
          class="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition cursor-pointer ${isActive ? 'bg-[#0a6ed1]/15 border-[#0a6ed1] text-white' : 'bg-transparent border-transparent hover:bg-slate-800/50 text-slate-300'}"
        >
          <div class="flex items-center gap-3.5">
            <span class="w-8 h-8 rounded-full shrink-0 shadow-sm" style="background: ${t.swatch}; border: 1.5px solid ${t.border};"></span>
            <span class="text-xs sm:text-sm font-medium">${t.name}</span>
          </div>
          ${isActive ? `
            <span class="w-5 h-5 rounded-full bg-[#0a6ed1] text-white flex items-center justify-center text-[11px] font-bold shrink-0">✓</span>
          ` : ''}
        </button>
      `;
    }).join('');
  }

  window.selectSapTheme = function (themeId) {
    applyTheme(themeId);
    renderThemeList();
  };

  window.openAppearanceSettings = function () {
    ensureSettingsModal();
    renderThemeList();
    const modal = document.getElementById('gu-settings-modal');
    if (modal) modal.classList.remove('hidden');
  };

  window.closeAppearanceSettings = function () {
    const modal = document.getElementById('gu-settings-modal');
    if (modal) modal.classList.add('hidden');
  };

  // Apply saved theme immediately
  applyTheme(getSavedTheme());
})();
