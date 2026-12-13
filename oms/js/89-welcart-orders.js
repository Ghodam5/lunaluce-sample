// Read the committed Welcart order snapshots through the authenticated OMS API.
state.welcartOrders = [];
state.welcartNotice = '';
const welcartSelection = new Set();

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
      return [line.sku, line.name, line.personalization];
    }));
    return !words.length || fuzzyMatch(terms.join(' '), words);
  });
}

function renderWelcartOrder(order) {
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

function welcartShippingCsv(orders, shipments) {
  // Quote separators and protect CSV text interpreted as formulas by spreadsheets.
  const cell = value => {
    const text = String(value ?? '');
    const safe = /^\s*[=+@-]|^[\t\r]/u.test(text) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const byId = new Map(shipments.map(item => [item.id, item.destination]));
  const header = ['注文番号', 'お届け先郵便番号', 'お届け先住所', '建物名', 'お届け先名称', 'お届け先電話番号',
    '品名', '到着希望日', '配送時間帯'];
  const rows = orders.map(order => {
    const ship = byId.get(order.id);
    if (!ship) throw new Error('注文 ' + order.number + ' の配送先が未取込です。Welcartから再送してください。');
    return [order.number, ship.postalCode, ship.address, ship.building, ship.name, ship.phone,
      order.lines.map(line => line.name).join('／'), order.delivery?.date, order.delivery?.time];
  });
  return [header, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

function renderWelcartExports(host, orders) {
  host.innerHTML = '<section class="panel"><h2>Welcartの制作指示・送り状CSV</h2><p>選択中 ' + orders.length +
    '件　' + orders.map(order => escapeHtml(order.number)).join('、') + '</p><div class="actions">' +
    '<button type="button" data-action="print-selected-welcart">制作指示書を印刷・PDF保存</button>' +
    '<button type="button" data-action="save-selected-welcart-work">制作指示書を保存（HTML）</button>' +
    '<button type="button" data-welcart-csv-load>送り状CSVを作る</button>' +
    '<button type="button" data-welcart-csv-download hidden>送り状CSVをダウンロード</button></div>' +
    '<p>配送会社の取り込み画面で列を割り当てるためのCSVです。1注文を1行で出します。</p>' +
    '<p role="status"></p><pre id="welcart-shipping-csv" hidden></pre></section>';
  const load = host.querySelector('[data-welcart-csv-load]');
  const download = host.querySelector('[data-welcart-csv-download]');
  const preview = host.querySelector('#welcart-shipping-csv');
  const status = host.querySelector('[role="status"]');
  load.addEventListener('click', async () => {
    load.disabled = true;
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
      preview.textContent = welcartShippingCsv(orders, shipments);
      preview.hidden = false;
      download.hidden = false;
      status.textContent = orders.length + '件の送り状CSVを作成しました。';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      load.disabled = false;
    }
  });
  download.addEventListener('click', () => {
    if (preview.textContent && !piiHidden()) {
      const suffix = orders.length === 1 ? orders[0].number : 'selected';
      downloadOrderCsv(preview.textContent, 'lunaluce_welcart_shipping_' + suffix + '.csv');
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
        state.welcartOrders = [];
        welcartSelection.clear();
        state.welcartNotice = '';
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
    emit('oms:list');
    setTimeout(load, 30000);
  }
  await load();
}
