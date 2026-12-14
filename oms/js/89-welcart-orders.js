// Read the committed Welcart order snapshots through the authenticated OMS API.
state.welcartOrders = [];
state.welcartNotice = '';
state.assignedWelcart = false;
const welcartSelection = new Set();

function assignedWelcartOnly() {
  return state.assignedWelcart || (location.hostname === 'oms-v2.srv2050136.hstgr.cloud' && piiHidden());
}

function selectedWelcartOrders() {
  return state.welcartOrders.filter(order => welcartSelection.has(order.id));
}

function selectWelcartOrders(orders, checked) {
  if (checked) state.orders.forEach(order => { order.selected = false; });
  orders.forEach(order => {
    if (checked) welcartSelection.add(order.id);
    else welcartSelection.delete(order.id);
  });
  emit('oms:list');
}

function visibleWelcartOrders() {
  if (state.activeChannel !== 'ALL' && state.activeChannel !== 'WELCART') return [];
  if (state.activeStatus !== 'ALL' && state.activeStatus !== '新規受付') return [];
  if (state.onlyUrgent || state.onlyWarning) return [];
  const words = fuzzyWords(state.query);
  return state.welcartOrders.filter(function (order) {
    const terms = [order.number, order.id].concat(order.lines.flatMap(function (line) {
      return order.printOnly ? line.parts.map(part => part.text) : [line.sku, line.name, line.personalization];
    }));
    return !words.length || fuzzyMatch(terms.join(' '), words);
  });
}

function renderWelcartOrder(order) {
  if (order.printOnly) {
    const lines = order.lines.map(line => '<div class="field"><span>数量・印刷する文字</span><strong style="white-space:pre-wrap">' +
      escapeHtml(line.quantity) + '点\n' + line.parts.map(part => escapeHtml(part.text)).join('\n') + '</strong></div>').join('');
    return '<article class="card" data-welcart-order="' + escapeHtml(order.number) + '">' +
      '<div class="card-bar"><label class="check">選択<input type="checkbox" aria-label="注文 ' +
      escapeHtml(order.number) + ' を選択" data-action="toggle-welcart" data-id="' + escapeHtml(order.id) + '"' +
      (welcartSelection.has(order.id) ? ' checked' : '') + '></label></div>' +
      '<div class="fields"><div class="field"><span>注文番号</span><strong><span class="badge ch-WELCART">自社Welcart・印刷用</span><br>' +
      escapeHtml(order.number) + '</strong></div>' + lines + '</div></article>';
  }
  const requested = [order.delivery?.date, order.delivery?.time].filter(Boolean).join(' ');
  const delivery = requested ? '<div class="field"><span>到着希望日時</span><strong>' +
    escapeHtml(requested) + '</strong></div>' : '';
  const lines = order.lines.map(function (line) {
    return '<div class="field"><span>商品・SKU・数量</span><strong>' +
      escapeHtml(line.name) + '<br>' + escapeHtml(line.sku) + ' × ' +
      escapeHtml(line.quantity) + '点</strong></div>' +
      '<div class="field"><span>名入れ</span><strong style="white-space:pre-wrap">' +
      escapeHtml(line.personalization || '—') + '</strong></div>';
  }).join('');
  return '<article class="card" data-welcart-order="' + escapeHtml(order.number) + '">' +
    '<div class="card-bar"><label class="check">選択<input type="checkbox" aria-label="注文 ' +
    escapeHtml(order.number) + ' を選択" data-action="toggle-welcart" data-id="' + escapeHtml(order.id) + '"' +
    (welcartSelection.has(order.id) ? ' checked' : '') + '></label>' +
    '<button type="button" class="open" data-action="open-welcart" data-id="' + escapeHtml(order.id) + '">名入れ詳細</button></div>' +
    '<div class="fields"><div class="field"><span>販路 / 注文番号</span><strong>' +
    '<span class="badge ch-WELCART">自社Welcart</span><br>' + escapeHtml(order.number) +
    '</strong></div>' + delivery + lines + '</div></article>';
}

function welcartWorkOrder(order) {
  const date = [order.delivery?.date, order.delivery?.time].filter(Boolean).join(' ');
  const sections = order.lines.map((line, index) => {
    const options = Object.entries(line.options || {'名入れのお名前': line.personalization || ''})
      .filter(([, value]) => value !== '');
    return '<section class="wo-sec" data-welcart-line="' + escapeHtml(line.id || index + 1) +
      '"><h3>明細 ' + (index + 1) + '　' + escapeHtml(line.name) + '</h3><p>SKU ' +
      escapeHtml(line.sku) + ' × ' + escapeHtml(line.quantity) + '点</p>' +
      (options.length ? '<dl>' + options.map(([key, value]) =>
        '<dt>' + escapeHtml(key) + '</dt><dd style="white-space:pre-wrap;overflow-wrap:anywhere">' +
        escapeHtml(value) + '</dd>').join('') + '</dl>' : '<p>名入れ・指定欄なし</p>') +
      '</section>';
  }).join('');
  return '<div class="wo-head"><div><p class="wo-title">制作指示書</p><p class="wo-id">自社Welcart　注文 ' +
    escapeHtml(order.number) + '　' + order.lines.length + '明細</p></div></div>' +
    (date ? '<p>到着希望日時　' + escapeHtml(date) + '</p>' : '') + sections;
}

function openWelcartDetails(id) {
  const order = state.welcartOrders.find(item => item.id === id);
  if (!order) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'panel';
  dialog.style.maxWidth = 'min(48rem, 94vw)';
  dialog.setAttribute('aria-label', 'Welcart受注の名入れ詳細');
  dialog.innerHTML = '<form method="dialog" class="actions"><button>閉じる</button>' +
    '<button type="button" data-action="print-welcart" data-id="' + escapeHtml(id) +
    '">制作指示書を印刷・PDF保存</button><button type="button" data-action="save-welcart-work" data-id="' +
    escapeHtml(id) + '">制作指示書を保存（HTML）</button></form>' + welcartWorkOrder(order);
  document.body.appendChild(dialog);
  dialog.addEventListener('close', () => dialog.remove(), {once: true});
  dialog.showModal();
}

function printWelcartOrders(orders) {
  if (orders.length) printWorkOrderDocument(orders.map(welcartWorkOrder).join('<hr>'));
}

function downloadWelcartWork(orders) {
  if (!orders.length) return;
  const body = '<!doctype html><html lang="ja"><meta charset="utf-8"><title>Welcart 制作指示書</title>' +
    '<style>body{font:16px/1.5 sans-serif;margin:2rem auto;padding:0 1rem;max-width:52rem}' +
    '.wo-title{font-size:1.5rem;font-weight:bold}.wo-sec{border-top:1px solid #888;break-inside:avoid}' +
    'dd{margin:.25rem 0 1rem}</style><body>' + orders.map(welcartWorkOrder).join('<hr>') + '</body></html>';
  const suffix = orders.length === 1 ? orders[0].number : 'selected';
  downloadOrderFile(new Blob([body], {type: 'text/html;charset=utf-8'}), 'lunaluce_welcart_work_' + suffix + '.html');
}

function welcartShippingCsv(orders, shipments, b2 = false) {
  // Quote separators and protect CSV text interpreted as formulas by spreadsheets.
  const cell = value => {
    const text = String(value ?? '');
    const safe = /^\s*[=+@-]|^[\t\r]/u.test(text) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const byId = new Map(shipments.map(item => [item.id, item.destination]));
  const header = ['注文番号', 'お届け先郵便番号', 'お届け先住所', '建物名', 'お届け先名称', 'お届け先電話番号',
    '品名', '到着希望日', '配送時間帯'];
  if (b2) {
    header[0] = 'お客様管理番号';
    header[6] = '品名１';
    header[7] = 'お届け予定日';
    header[8] = '配達時間帯';
  }
  const rows = orders.map(order => {
    const ship = byId.get(order.id);
    if (!ship) throw new Error('注文 ' + order.number + ' の配送先が未取込です。Welcartから再送してください。');
    if (b2 && (!/^\d{1,20}$/.test(order.number) || !ship.postalCode || !ship.address || !ship.name || !ship.phone)) {
      throw new Error('注文 ' + order.number + ' の管理番号か、お届け先の必須項目を確認してください。');
    }
    const dates = b2 ? String(order.delivery?.date || '').replace(/-/g, '/') : order.delivery?.date;
    const rawTime = order.delivery?.time;
    const slot = String(rawTime || '').normalize('NFKC').replace(/\s/g, '');
    const label = slot.match(/^(\d{1,2})(?:時|:00)?[〜~～–-](\d{1,2})(?:時|:00)?$/);
    const b2Slot = slot === '午前中' ? '0812' : label ? label[1].padStart(2,'0') + label[2].padStart(2,'0') : '';
    if (b2 && slot && !['指定なし','なし'].includes(slot) && !['0812','1416','1618','1820','1921'].includes(b2Slot)) {
      throw new Error('注文 ' + order.number + ' の時間帯をヤマトB2で設定し直してください。');
    }
    return [order.number, ship.postalCode, ship.address, ship.building, ship.name, ship.phone,
      order.lines.map(line => line.name).join('／'), dates, b2 ? b2Slot : rawTime];
  });
  return [header, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

function renderWelcartExports(host, orders) {
  host.innerHTML = '<section class="panel"><h2>Welcartの制作指示・送り状CSV</h2><p>選択中 ' + orders.length +
    '件　' + orders.map(order => escapeHtml(order.number)).join('、') + '</p><div class="actions">' +
    '<button type="button" data-action="print-selected-welcart">制作指示書を印刷・PDF保存</button>' +
    '<button type="button" data-action="save-selected-welcart-work">制作指示書を保存（HTML）</button>' +
    '<button type="button" data-welcart-labels>シール・サンクスカードを面付け印刷</button>' +
    '<button type="button" class="primary" data-welcart-csv-load>送り状CSVを作る</button>' +
    '<button type="button" data-welcart-csv-download hidden>送り状CSVをダウンロード</button></div>' +
    '<p><label>送り状の形式 <select data-welcart-export-format><option value="common">共通CSV</option><option value="b2">ヤマトB2（取込みパターン用）</option></select></label></p>' +
    '<p>1注文を1行で出します。B2では「外部データから発行」で、取込みパターンに列を割り当ててください。荷送人と請求先はB2で設定します。</p>' +
    '<details><summary>ヤマトB2の送り状番号を照合</summary><p>発行済CSVを選び、選択中のOMS注文番号と照合します。</p><label>発行済CSV <input type="file" accept=".csv,text/csv" data-b2-tracking></label><div data-b2-result role="status"></div>' +
    '<button type="button" data-b2-tracking-download hidden>照合した送り状番号をCSV保存</button></details>' +
    '<p role="status"></p><pre id="welcart-shipping-csv" hidden></pre></section>';
  host.querySelector('[data-welcart-labels]').addEventListener('click', () => openLabelSheet(orders));
  attachB2Tracking(host, orders);
  const format = host.querySelector('[data-welcart-export-format]');
  const load = host.querySelector('[data-welcart-csv-load]');
  const download = host.querySelector('[data-welcart-csv-download]');
  const preview = host.querySelector('#welcart-shipping-csv');
  const status = host.querySelector('[role="status"]');
  let csvB2 = false;
  format.addEventListener('change', () => {
    download.hidden = true;
    preview.hidden = true;
    preview.textContent = '';
    status.textContent = '選んだ形式で送り状CSVを作成してください。';
  });
  load.addEventListener('click', async () => {
    load.disabled = true;
    format.disabled = true;
    csvB2 = format.value === 'b2';
    download.hidden = true;
    preview.hidden = true;
    preview.textContent = '';
    status.textContent = '配送先を確認しています…';
    try {
      const query = new URLSearchParams({shipping: orders.map(order => order.id).join(',')});
      const result = await fetch('/welcart-intake/v1/orders?' + query, {
        credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000)
      });
      if (!result.ok) throw new Error('配送先を取得できませんでした。接続を確認してもう一度お試しください。');
      const {shipments} = await result.json();
      preview.textContent = welcartShippingCsv(orders, shipments, csvB2);
      preview.hidden = false;
      download.hidden = false;
      status.textContent = orders.length + '件の送り状CSVを作成しました。';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      load.disabled = false;
      format.disabled = false;
    }
  });
  download.addEventListener('click', () => {
    if (preview.textContent && !piiHidden()) {
      const suffix = orders.length === 1 ? orders[0].number : 'selected';
      downloadOrderCsv(preview.textContent, (csvB2 ? 'yamato_b2_' : 'lunaluce_welcart_shipping_') + suffix + '.csv');
    }
  });
}

async function startWelcartOrders() {
  if (location.hostname !== 'oms-v2.srv2050136.hstgr.cloud') return;
  async function load() {
    try {
      const response = await fetch('/welcart-intake/v1/orders', {
        credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000)
      });
      if (response.status === 403) {
        // サーバーの認証で担当分だけ読む。ヘッダーのログイン表示が完了するまで待たない。
        const assigned = await fetch('/work-api/print-assignments', {
          credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000)
        });
        if (assigned.status === 403 && !piiHidden()) {
          state.welcartOrders = [];
          state.welcartNotice = '';
        } else {
          if (!assigned.ok) throw new Error('Cannot load assignments');
          const result = await assigned.json();
          if (result.ok !== true || !Array.isArray(result.orders)) throw new Error('Invalid assignment response');
          state.assignedWelcart = true;
          state.welcartOrders = result.orders;
          state.welcartNotice = '<p class="hint">担当のWelcart受注です。注文を選ぶと共通用紙で面付け印刷できます。</p>';
        }
      } else {
        if (!response.ok) throw new Error('Cannot load Welcart orders');
        const result = await response.json();
        if (result.result !== 'ok' || !Array.isArray(result.orders)) throw new Error('Invalid order response');
        state.welcartOrders = result.orders;
        state.welcartNotice = result.orders.length >= 100
          ? '<p class="hint">Welcartの取り込みは最新100件を表示しています。</p>' : '';
      }
    } catch {
      state.welcartOrders = [];
      state.welcartNotice = '<p class="hint" role="status">Welcartの受注を読み込めません。再試行しています。</p>';
    }
    const ids = new Set(state.welcartOrders.map(order => order.id));
    for (const id of welcartSelection) if (!ids.has(id)) welcartSelection.delete(id);
    emit('oms:list');
    setTimeout(load, 30000);
  }
  await load();
}
