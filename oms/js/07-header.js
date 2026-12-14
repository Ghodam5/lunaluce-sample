// Luna Luce OMS 部品JS: 07-header（元は luna_luce_oms_ui_v2.html の <script>。並び順どおりに読み込む）
    // 新OMS（v2）の見分け。文言と色はここだけ直せば変わる（旧OMSは oms-split-builder なので出ない）
    const OMS_EDITION = { label: '新OMS v2', note: 'テスト中', color: '#2f6fb5' };
    function renderHeaderBrand(host) {
      host.innerHTML = '<div class="brand"><div class="mark" aria-hidden="true">L</div><h1>Luna Luce<span class="badge">OMS 2.58</span><span class="badge edition" style="background:' + OMS_EDITION.color + '">' + escapeHtml(OMS_EDITION.label) + (OMS_EDITION.note ? '<small>' + escapeHtml(OMS_EDITION.note) + '</small>' : '') + '</span></h1><span class="who" data-slot="user"></span></div>';
      if (document.title.indexOf(OMS_EDITION.label) !== 0) document.title = OMS_EDITION.label + '｜' + document.title;
      if (typeof renderHeaderUser === 'function') renderHeaderUser(host.querySelector('[data-slot="user"]')); // 42-header-user
    }
    function renderHeaderStatus(host) {
      function paint() {
        host.innerHTML = '<div class="status-row"><div class="status-copy"><p class="status-live"><span class="dot"></span>ダミー注文 · 本番取込は未接続</p><p class="status-time">最終同期: ' + escapeHtml(state.lastSync) + '</p></div><button type="button" data-action="manual-sync">今すぐ全販路取込</button></div>';
      }
      paint();
      on('oms:sync', paint);
    }
    function renderOmsTabList(host, label, availableTabs, selectedTab) {
      host.setAttribute('role', 'tablist');
      host.setAttribute('aria-label', label);
      function selectActiveTab() {
        host.querySelectorAll('[role="tab"]').forEach(function (button) {
          const selected = button.dataset.tab === selectedTab();
          button.tabIndex = selected ? 0 : -1;
          button.setAttribute('aria-selected', String(selected));
        });
      }
      function paint() {
        host.innerHTML = availableTabs().map(function (tab) {
          return '<button type="button" role="tab" id="oms-tab-' + tab.id + '" aria-controls="oms-panel-' + tab.id + '" data-action="switch-tab" data-tab="' + tab.id + '">' + escapeHtml(tab.label) + '</button>';
        }).join('');
        selectActiveTab();
      }
      host.addEventListener('keydown', function (event) {
        const tabs = [...host.querySelectorAll('[role="tab"]')];
        const index = tabs.indexOf(event.target);
        const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
        if (index < 0 || !keys.includes(event.key)) return;
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 :
          (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        event.preventDefault();
        switchTab(tabs[next].dataset.tab);
        host.querySelector('[aria-selected="true"]')?.focus();
      });
      paint();
      on('oms:tab', selectActiveTab);
      on('oms:me', paint);
    }
    function renderHeaderTabs(host) {
      renderOmsTabList(host, 'OMSのメニュー', function () {
        return HEADER_TABS.filter(function (tab) {
          return !piiHidden() || tab.id === 'system' || WORKER_TABS.includes(tab.id);
        });
      }, function () {
        return isSystemTab(state.activeTab) ? 'system' : state.activeTab;
      });
    }
    const HEADER_PARTS = [
      { name: 'header-brand', render: renderHeaderBrand },
      { name: 'header-status', render: renderHeaderStatus },
      { name: 'header-tabs', render: renderHeaderTabs }
    ];
    function renderHeader(host) {
      host.innerHTML = '<div class="header-spacer"></div><div class="header-bar"><div class="edition-line" style="background:' + OMS_EDITION.color + '"></div><div class="header-stack" data-slot="stack"></div></div>';
      mountOrdered(host.querySelector('[data-slot="stack"]'), HEADER_PARTS);
      const bar = host.querySelector('.header-bar');
      let away = false;
      function measure() {
        host.style.setProperty('--header-h', bar.offsetHeight + 'px');
      }
      measure();
      if (window.ResizeObserver) {
        const observer = new ResizeObserver(measure);
        observer.observe(bar);
      }
      window.addEventListener('resize', measure);
      window.addEventListener('scroll', function () {
        const y = window.scrollY || document.documentElement.scrollTop || 0;
        let next = away;
        if (!away && y > bar.offsetHeight + 24) next = true;
        else if (away && y <= 2) next = false;
        if (next === away) return;
        away = next;
        host.classList.toggle('is-away', away);
      }, { passive: true });
    }

