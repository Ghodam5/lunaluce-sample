// Read the committed Welcart order snapshots through the authenticated OMS API.
state.welcartOrders = [];
state.welcartNotice = '';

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
    '<div class="fields"><div class="field"><span>販路 / 注文番号</span><strong>' +
    '<span class="badge ch-WELCART">自社Welcart</span><br>' + escapeHtml(order.number) +
    '</strong></div>' + delivery + lines + '</div></article>';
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
