// Luna Luce OMS 部品JS: 15-main（元は luna_luce_oms_ui_v2.html の <script>。並び順どおりに読み込む）
    function renderMain(host) {
      host.setAttribute('role', 'main');
      host.innerHTML = '<div data-tab-panel="dashboard"></div><div data-tab-panel="simulator" hidden></div><div data-tab-panel="carrier" hidden></div><div data-tab-panel="builder" hidden></div><div data-tab-panel="channels" hidden></div><div data-tab-panel="voice" hidden></div><div data-tab-panel="worklog" hidden></div><div data-tab-panel="namerules" hidden></div><div data-tab-panel="reference" hidden></div>';
      host.querySelectorAll('[data-tab-panel]').forEach(panel => {
        panel.id = 'oms-panel-' + panel.dataset.tabPanel;
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', 'oms-tab-' + panel.dataset.tabPanel);
      });
      mountOrdered(host.querySelector('[data-tab-panel="dashboard"]'), [{ name: 'tab-dashboard', render: renderDashboard }]);
      mountOrdered(host.querySelector('[data-tab-panel="simulator"]'), [{ name: 'tab-simulator', render: renderSimulatorTab }]);
      mountOrdered(host.querySelector('[data-tab-panel="carrier"]'), [{ name: 'tab-carrier', render: renderCarrierTab }]);
      mountOrdered(host.querySelector('[data-tab-panel="builder"]'), [{ name: 'tab-builder', render: renderBuilderTab }]);
      mountOrdered(host.querySelector('[data-tab-panel="channels"]'), [{ name: 'tab-channels', render: renderChannelTab }]);
      mountOrdered(host.querySelector('[data-tab-panel="voice"]'), [{ name: 'tab-voice', render: renderVoiceTab }]);
      mountOrdered(host.querySelector('[data-tab-panel="worklog"]'), [{ name: 'tab-worklog', render: renderWorkLogTab }]);
      mountOrdered(host.querySelector('[data-tab-panel="namerules"]'), [{ name: 'tab-namerules', render: renderNameRulesTab }]);
      const reference = host.querySelector('[data-tab-panel="reference"]');
      reference.innerHTML = '<h2>システム・資料</h2><details><summary>販路の見取り図・名入れ制作の流れを見る</summary><div data-reference="architecture"></div></details><details><summary>データベースのテーブルを見る</summary><div data-reference="schema"></div></details>';
      mountOrdered(reference.querySelector('[data-reference="architecture"]'), [{ name: 'tab-architecture', render: renderArchitectureTab }]);
      mountOrdered(reference.querySelector('[data-reference="schema"]'), [{ name: 'tab-schema', render: renderSchemaTab }]);
    }

