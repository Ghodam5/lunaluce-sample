// Read the committed Welcart order snapshots through the authenticated OMS API.
state.welcartOrders = [];
state.welcartNotice = '';
state.assignedWelcart = false;
const welcartSelection = new Set();
const welcartPrintEdits = new Map();
const welcartPrintFields = [['name', '名入れの名前'], ['message', '自由文'], ['other', '指定の文面']];

function rememberWelcartPrintEdits(edits) {
  for (const edit of edits) {
    if (edit.version >= (welcartPrintEdits.get(edit.number)?.version || 0)) welcartPrintEdits.set(edit.number, edit);
  }
}

function applyWelcartPrintEdit(order) {
  const edit = welcartPrintEdits.get(order.number);
  const changed = new Set(edit?.changed || []);
  return { ...order, lines: order.lines.map(({ production, ...line }) => {
    const index = changed.has(String(line.id)) ? edit.lineIds.indexOf(String(line.id)) : -1;
    return index >= 0 ? { ...line, production: edit.order.lines[index] } : line;
  }) };
}

async function freshWelcartOrders(orders) {
  if (!orders.length) return [];
  if (orders.some(order => order.printOnly)) throw Error('担当注文は面付け印刷から出力してください。');
  const result = await workApi('GET', '/print-order-edits?orders=' +
    encodeURIComponent(orders.map(order => order.number).join(',')));
  if (!Array.isArray(result.edits) || orders.some(order => !result.edits.some(edit =>
    edit.number === order.number && Number.isSafeInteger(edit.version) && edit.version >= 0))) {
    throw Error('最新の制作内容を取得できません。');
  }
  rememberWelcartPrintEdits(result.edits);
  for (const order of orders) {
    const edit = welcartPrintEdits.get(order.number);
    const ids = order.lines.map(line => String(line.id));
    if (edit?.order && (!Array.isArray(edit.lineIds) || edit.lineIds.length !== ids.length ||
      edit.order.lines.length !== ids.length || new Set(ids).size !== ids.length ||
      ids.some(id => !edit.lineIds.includes(id)))) {
      throw Error('注文の明細が変わりました。受注一覧を読み直してください。');
    }
  }
  return orders.map(applyWelcartPrintEdit);
}

function showWelcartPrintEdit(order) {
  const current = applyWelcartPrintEdit(order);
  state.welcartOrders = state.welcartOrders.map(item => item.id === current.id ? current : item);
  emit('oms:list');
  return current;
}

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
      return order.printOnly ? line.parts.map(part => part.text) : [line.sku, line.name,
        line.production ? line.production.parts.map(part => part.text).join('\n') : line.personalization];
    }));
    return !words.length || fuzzyMatch(terms.join(' '), words);
  });
}

// Why an order must not be shipped yet. The same list is checked when the shipping CSV is made.
function welcartHolds(state) {
  if (!state) return ['入金・取消の情報が未取込です。Welcartから再送してください'];
  return [
    state.cancelled && 'キャンセルされた注文です',
    state.changed && '受付の後に内容の訂正が届いています。「詳細・修正」で確認してください',
    ['unpaid', 'pending'].includes(state.payment) && '入金が確認できていません',
    state.overseas && '海外宛てのため手動で対応してください'
  ].filter(Boolean);
}

// What must not be made. Workers only get flags (no order details), so an unanswered check stops them.
function welcartMakingStops(order) {
  if (order.printOnly && !order.hold?.known) return ['キャンセルの確認ができません。管理者に確認してください'];
  const flags = order.printOnly ? order.hold : order.state;
  return [
    flags?.cancelled && 'キャンセルされた注文です',
    flags?.changed && '内容が訂正されています。管理者に確認してください',
    order.printOnly && flags?.revised && '内容が訂正されました。指示書を登録し直すまで作らないでください'
  ].filter(Boolean);
}

function withWelcartHolds(orders, holds) {
  const byNumber = new Map(holds.map(hold => [hold.number, hold]));
  return orders.map(order => ({ ...order, hold: byNumber.get(order.number) }));
}

async function loadWelcartHolds(orders) {
  if (!orders.length) return orders;
  try {
    const response = await fetch('/welcart-intake/v1/orders?' +
      new URLSearchParams({holds: orders.map(order => order.number).join(',')}), {
      credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error('Cannot check holds');
    return withWelcartHolds(orders, (await response.json()).holds);
  } catch {
    return withWelcartHolds(orders, []);
  }
}

function welcartMakingNotice(order) {
  const stops = welcartMakingStops(order);
  return (stops.length ? '<p class="hint" role="status"><strong>作らないでください：' +
      escapeHtml(stops.join('／')) + '</strong></p>' : '') +
    (!stops.length && order.hold?.unpaid ? '<p class="hint" role="status">入金が未確認の注文です</p>' : '');
}

function welcartHoldNotice(order) {
  const holds = welcartHolds(order.state);
  const note = order.state?.note?.trim();
  return (holds.length ? '<p class="hint" role="status"><strong>出荷できません：' +
      escapeHtml(holds.join('／')) + '</strong></p>' : '') +
    (note ? '<p><b>備考（要確認）</b><br><span style="white-space:pre-wrap">' + escapeHtml(note) + '</span></p>' : '') +
    (order.memo ? '<p><b>対応メモ</b><br><span style="white-space:pre-wrap">' + escapeHtml(order.memo) + '</span></p>' : '');
}

function renderWelcartOrder(order) {
  if (order.printOnly) {
    const lines = order.lines.map(line => '<div class="field"><span>数量・印刷する文字</span><strong style="white-space:pre-wrap">' +
      escapeHtml(line.quantity) + '点\n' + line.parts.map(part => escapeHtml(part.text)).join('\n') + '</strong></div>').join('');
    return '<article class="card" data-welcart-order="' + escapeHtml(order.number) + '">' +
      '<div class="card-bar"><label class="check">選択<input type="checkbox" aria-label="注文 ' +
      escapeHtml(order.number) + ' を選択" data-action="toggle-welcart" data-id="' + escapeHtml(order.id) + '"' +
      (welcartSelection.has(order.id) ? ' checked' : '') + '></label></div>' +
      welcartMakingNotice(order) + '<div class="fields"><div class="field"><span>注文番号</span><strong><span class="badge ch-WELCART">自社Welcart・印刷用</span><br>' +
      escapeHtml(order.number) + '</strong></div>' + lines + '</div></article>';
  }
  const requested = [order.delivery?.date, order.delivery?.time].filter(Boolean).join(' ');
  const delivery = requested ? '<div class="field"><span>到着希望日時</span><strong>' +
    escapeHtml(requested) + '</strong></div>' : '';
  const lines = order.lines.map(function (line) {
    const revision = '注文欄の受付版';
    const hasOrderFields = Object.hasOwn(line.options || {}, revision);
    const hasChoices = hasOrderFields && Object.entries(line.options).some(([label, value]) =>
      label !== revision && typeof value === 'string' && value.trim() && value !== '#NONE#');
    const personalization = line.production ? line.production.parts.map(part => part.text).join('\n') :
      line.personalization || (hasChoices ? '指定あり（名入れ詳細で確認）' : '');
    return '<div class="field"><span>商品・SKU・数量</span><strong>' +
      escapeHtml(line.name) + '<br>' + escapeHtml(line.sku) + ' × ' +
      escapeHtml(line.production?.quantity ?? line.quantity) + '点</strong></div>' +
      '<div class="field"><span>' + (hasOrderFields ? '名入れ・商品指定' : '名入れ') + '</span><strong style="white-space:pre-wrap">' +
      escapeHtml(personalization || '—') +
      (line.production ? '<br><small>OMS修正済み</small>' : '') + '</strong></div>';
  }).join('');
  return '<article class="card" data-welcart-order="' + escapeHtml(order.number) + '">' +
    '<div class="card-bar"><label class="check">選択<input type="checkbox" aria-label="注文 ' +
    escapeHtml(order.number) + ' を選択" data-action="toggle-welcart" data-id="' + escapeHtml(order.id) + '"' +
    (welcartSelection.has(order.id) ? ' checked' : '') + '></label>' +
    '<button type="button" class="open" data-action="open-welcart" data-id="' + escapeHtml(order.id) + '">詳細・修正</button></div>' +
    welcartHoldNotice(order) + '<div class="fields"><div class="field"><span>販路 / 注文番号</span><strong>' +
    '<span class="badge ch-WELCART">自社Welcart</span><br>' + escapeHtml(order.number) +
    '</strong></div>' + delivery + lines + '</div></article>';
}

function welcartWorkOrder(order) {
  const date = [order.delivery?.date, order.delivery?.time].filter(Boolean).join(' ');
  const sections = order.lines.map((line, index) => {
    const options = Object.entries(line.options || {'名入れのお名前': line.personalization || ''})
      .filter(([, value]) => value !== '');
    const corrected = line.production ? '<p><b>OMSの制作内容（修正済み）</b></p>' +
      (line.production.parts.length ? '<dl>' + line.production.parts.map(part =>
        '<dt>' + escapeHtml(welcartPrintFields.find(([kind]) => kind === part.kind)?.[1] || '') +
        '</dt><dd style="white-space:pre-wrap">' + escapeHtml(part.text) + '</dd>').join('') + '</dl>' :
        '<p>印刷する文字の指定なし</p>') + (options.length ? '<p><b>Welcartの元の指定</b></p>' : '') : '';
    return '<section class="wo-sec" data-welcart-line="' + escapeHtml(line.id || index + 1) +
      '"><h3>明細 ' + (index + 1) + '　' + escapeHtml(line.name) + '</h3><p>SKU ' +
      escapeHtml(line.sku) + ' × ' + escapeHtml(line.production?.quantity ?? line.quantity) + '点</p>' + corrected +
      (options.length ? '<dl>' + options.map(([key, value]) =>
        '<dt>' + escapeHtml(key) + '</dt><dd style="white-space:pre-wrap;overflow-wrap:anywhere">' +
        escapeHtml(value) + '</dd>').join('') + '</dl>' : '<p>名入れ・指定欄なし</p>') +
      '</section>';
  }).join('');
  return '<div class="wo-head"><div><p class="wo-title">制作指示書</p><p class="wo-id">自社Welcart　注文 ' +
    escapeHtml(order.number) + '　' + order.lines.length + '明細</p></div></div>' +
    welcartHoldNotice(order) + (date ? '<p>到着希望日時　' + escapeHtml(date) + '</p>' : '') + sections;
}

function openWelcartDetails(id) {
  const order = state.welcartOrders.find(item => item.id === id);
  if (!order || order.printOnly) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'panel';
  dialog.style.maxWidth = 'min(48rem, 94vw)';
  dialog.setAttribute('aria-label', 'Welcart受注の詳細・修正');
  const canEdit = ['admin', 'staff'].includes(state.me?.role) && !order.printOnly;
  dialog.innerHTML = '<form method="dialog" class="actions"><button>閉じる</button>' +
    '<button type="button" data-action="print-welcart" data-id="' + escapeHtml(id) +
    '">制作指示書を印刷・PDF保存</button><button type="button" data-action="save-welcart-work" data-id="' +
    escapeHtml(id) + '">制作指示書を保存（HTML）</button></form>' +
    (canEdit ? '<details class="sheet-save-panel" data-welcart-fix' + (order.state?.changed ? ' open' : '') +
    '><summary>訂正の確認・お届け先などの修正</summary><div data-fix-body><p>読み込んでいます。</p></div></details>' +
    '<details class="sheet-save-panel" data-welcart-edit><summary>名入れ・数量を修正</summary>' +
      '<p>OMSの制作と印刷に使う内容です。Welcartで確定した注文や決済は保持します。</p>' +
      '<form><div data-edit-lines></div><div class="sheet-buttons">' +
      '<button type="submit" disabled>OMSに修正を保存</button>' +
      '<button type="button" data-edit-reset hidden>Welcartの元の内容に戻す</button></div>' +
      '<p role="status"></p></form></details>' : '') +
    '<div data-welcart-detail-body>' + welcartWorkOrder(order) + '</div>';
  document.body.appendChild(dialog);
  if (canEdit) {
    wireWelcartCorrections(dialog, order);
    wireWelcartProductionEdit(dialog, order);
  }
  dialog.addEventListener('close', () => dialog.remove(), {once: true});
  dialog.showModal();
}

function wireWelcartProductionEdit(dialog, order) {
  const editor = dialog.querySelector('[data-welcart-edit]');
  const form = editor.querySelector('form');
  const fields = editor.querySelector('[data-edit-lines]');
  const status = editor.querySelector('[role=status]');
  const reset = form.querySelector('[data-edit-reset]');
  const original = printSheetLines([order], { original: true });
  const fieldText = (parts, kind) => parts.filter(part => part.kind === kind).map(part => part.text).join('\n');
  let version;
  let busy = false;

  function render() {
    const edit = welcartPrintEdits.get(order.number);
    version = edit?.version || 0;
    const current = showWelcartPrintEdit(order);
    dialog.querySelector('[data-welcart-detail-body]').innerHTML = welcartWorkOrder(current);
    fields.innerHTML = current.lines.map((line, index) => {
      const active = line.production || original[index];
      return '<fieldset class="panel" data-edit-line><legend>明細 ' + (index + 1) + '　' + escapeHtml(line.name) +
        '（' + escapeHtml(line.sku) + '）</legend><div class="sheet-form">' +
        '<label>数量<input name="quantity" type="number" required min="1" max="5000" step="1" value="' +
        escapeHtml(active.quantity) + '"></label>' + welcartPrintFields.map(([kind, label]) =>
          '<label>' + label + '<textarea name="' + kind + '" rows="2" maxlength="2000">' +
          escapeHtml(fieldText(active.parts, kind)) + '</textarea></label>').join('') + '</div></fieldset>';
    }).join('');
    reset.hidden = !edit?.order;
  }

  function setBusy(value) {
    busy = value;
    for (const control of form.querySelectorAll('button, input, textarea')) control.disabled = value || version === undefined;
  }

  editor.addEventListener('toggle', async () => {
    if (!editor.open || busy) return;
    version = undefined;
    setBusy(true);
    status.textContent = 'OMSの制作内容を読み込んでいます。';
    try {
      const result = await workApi('GET', '/print-order-edits?orders=' + encodeURIComponent(order.number));
      rememberWelcartPrintEdits(result.edits);
      render();
      status.textContent = '';
    } catch (error) { status.textContent = error.message; }
    finally { setBusy(false); }
  });

  async function saveEdit(restore) {
    if (busy || version === undefined) return;
    const lines = [...fields.querySelectorAll('[data-edit-line]')].map((row, index) => {
      const quantity = row.querySelector('[name=quantity]').valueAsNumber;
      const base = original[index];
      const parts = welcartPrintFields.flatMap(([kind]) => {
        const text = row.querySelector('[name=' + kind + ']').value;
        if (text === fieldText(base.parts, kind)) return base.parts.filter(part => part.kind === kind);
        return text.trim() ? [{ kind, text }] : [];
      });
      return { id: String(order.lines[index].id), quantity, parts };
    });
    const changed = lines.filter((line, index) => line.quantity !== original[index].quantity ||
      welcartPrintFields.some(([kind]) => fieldText(line.parts, kind) !== fieldText(original[index].parts, kind)))
      .map(line => line.id);
    const action = restore || !changed.length ? 'reset' : 'save';
    setBusy(true);
    try {
      const result = await workApi('POST', '/print-order-edits', { number: order.number, action, version, lines, changed });
      rememberWelcartPrintEdits([result.edit]);
      render();
      status.textContent = action === 'save' ? 'OMSに制作内容を保存しました。' : 'Welcartの元の制作内容に戻しました。';
    } catch (error) { status.textContent = error.message; }
    finally { setBusy(false); }
  }
  form.addEventListener('submit', event => { event.preventDefault(); saveEdit(false); });
  reset.addEventListener('click', () => saveEdit(true));
}

async function printWelcartOrders(orders) {
  try {
    const fresh = await freshWelcartOrders(orders);
    if (fresh.length) printWorkOrderDocument(fresh.map(welcartWorkOrder).join('<hr>'));
  } catch (error) { showToast(error.message); }
}

async function downloadWelcartWork(orders) {
  try { orders = await freshWelcartOrders(orders); }
  catch (error) { showToast(error.message); return; }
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
  // The server's answer is newer than the list on screen.
  const states = new Map(shipments.map(item => [item.id, item.state]));
  const header = ['注文番号', 'お届け先郵便番号', 'お届け先住所', '建物名', 'お届け先名称', 'お届け先電話番号',
    '品名', '到着希望日', '配送時間帯'];
  if (b2) {
    header[0] = 'お客様管理番号';
    header[6] = '品名１';
    header[7] = 'お届け予定日';
    header[8] = '配達時間帯';
  }
  const rows = orders.map(order => {
    const holds = welcartHolds(states.get(order.id));
    if (holds.length) throw new Error('注文 ' + order.number + ' は出荷できません：' + holds.join('／'));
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
  async function load(repeat = true) {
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
          state.welcartOrders = await loadWelcartHolds(result.orders);
          state.welcartNotice = '<p class="hint">担当のWelcart受注です。注文を選ぶと共通用紙で面付け印刷できます。</p>' +
            (result.blocked ? '<p class="hint" role="status">明細を照合できない担当注文があります。管理者に担当の再登録を依頼してください。</p>' : '');
        }
      } else {
        if (!response.ok) throw new Error('Cannot load Welcart orders');
        const result = await response.json();
        if (result.result !== 'ok' || !Array.isArray(result.orders)) throw new Error('Invalid order response');
        state.welcartOrders = await freshWelcartOrders(result.orders);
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
    if (repeat) setTimeout(load, 30000);
  }
  // 修正の直後に一覧へ反映する。定期読み込みの予約は増やさない。
  state.reloadWelcart = () => load(false);
  await load();
}
