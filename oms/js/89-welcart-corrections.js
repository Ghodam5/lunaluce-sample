// 受注の訂正の確認と、電話・メールなどで受けた修正。Welcartを開かなくてもOMSで終わるようにする。
const welcartRoutes = [['phone', '電話'], ['mail', 'メール'], ['rakuten', '楽天のメッセージ'], ['yahoo', 'Yahoo!のメッセージ'], ['other', 'その他']];
const welcartFixLabels = {destination: 'お届け先', delivery: '到着希望日時', memo: '対応メモ', confirm: '訂正を確認して反映', release: '作業の停止を解除'};
const welcartTimeSlots = ['午前中', '14時〜16時', '16時〜18時', '18時〜20時', '19時〜21時'];

function welcartValueText(field, value) {
  if (value == null || value === '') return 'なし';
  if (field === 'destination') {
    return ['〒' + value.postalCode, value.address + (value.building ? ' ' + value.building : ''), value.name, value.phone].join('\n');
  }
  if (field === 'delivery') return [value.date, value.time].filter(Boolean).join(' ') || 'なし';
  return String(value);
}

function welcartLineText(line) {
  if (!line) return 'なし';
  return [line.sku + ' × ' + line.quantity + '点'].concat(Object.entries(line.options || {})
    .filter(([, value]) => value !== '').map(([key, value]) => key + '：' + value)).join('\n');
}

// 変わったところだけを「変更前・変更後」で返す。
function welcartDiffRows(before, after) {
  const rows = [];
  const add = (label, field, from, to) => { if (from !== to) rows.push({label, field, before: from, after: to}); };
  const ids = [...new Set([...before.lines, ...after.lines].map(line => line.id))];
  ids.forEach((id, index) => {
    const from = before.lines.find(line => line.id === id), to = after.lines.find(line => line.id === id);
    add('明細 ' + (index + 1) + '　' + (to || from).name, 'lines', welcartLineText(from), welcartLineText(to));
  });
  for (const field of ['destination', 'delivery']) {
    add(welcartFixLabels[field], field, welcartValueText(field, before[field]), welcartValueText(field, after[field]));
  }
  add('合計金額', 'amount', before.amount + '円', after.amount + '円');
  return rows;
}

function welcartCorrectionHtml(detail) {
  const cell = text => '<td style="white-space:pre-wrap;vertical-align:top;padding:.25rem .5rem;border:1px solid #888">' + escapeHtml(text) + '</td>';
  let html = '';
  if (detail.changed) {
    const rows = detail.latest ? welcartDiffRows(detail.welcart, detail.latest) : [];
    const conflicts = rows.map(row => row.field).filter((field, i, all) => Object.hasOwn(detail.edits, field) && all.indexOf(field) === i);
    html += '<section data-fix-confirm><h3>訂正が届いています</h3>' +
      (rows.length ? '<table style="border-collapse:collapse;width:100%"><tr><th>項目</th><th>変更前</th><th>変更後</th></tr>' +
        rows.map(row => '<tr>' + cell(row.label) + cell(row.before) + cell(row.after) + '</tr>').join('') + '</table>' :
        '<p>' + (detail.latest ? '受付の内容との違いはありません。' : '届いた内容が保存されていないため、比べられません。今の内容で進めてよいか確認してください。') + '</p>') +
      conflicts.map(field => '<p><b>' + welcartFixLabels[field] + '</b>はOMSで直しています（今の内容：' +
        escapeHtml(welcartValueText(field, detail.edits[field])) + '）<br><label class="check"><input type="checkbox" name="use" value="' +
        field + '">OMSの修正をやめて、届いた内容を使う</label></p>').join('') +
      '<p>反映するまで、この注文は作らない・出荷できない状態です。</p>' +
      '<button type="button" class="primary" data-fix-apply>確認して反映</button></section>';
  }
  if (detail.linesRevised) {
    html += '<section data-fix-release><p>訂正を反映しました。作業員に指示書を登録し直すまで、作業員の画面は「作らないでください」のままです。</p>' +
      '<button type="button" data-fix-unstop>登録し直したので停止を解除</button></section>';
  }
  const d = detail.current.destination || {postalCode: '', address: '', building: '', name: '', phone: ''};
  const delivery = detail.current.delivery || {date: '', time: ''};
  const slots = welcartTimeSlots.concat(delivery.time && !welcartTimeSlots.includes(delivery.time) ? [delivery.time] : []);
  const input = (name, label, value, attrs = '') => '<label>' + label + '<input name="' + name + '" value="' + escapeHtml(value || '') + '" ' + attrs + '></label>';
  const how = '<div class="sheet-form"><label>受けた経路<select name="route">' +
    welcartRoutes.map(([value, label]) => '<option value="' + value + '">' + label + '</option>').join('') + '</select></label>' +
    '<label>メモ（任意）<input name="note" maxlength="500"></label></div>';
  const form = (field, body) => '<form data-fix-edit="' + field + '" class="panel"><h4>' + welcartFixLabels[field] + '</h4>' + body + how +
    '<button type="submit">保存</button></form>';
  html += '<h3>電話・メールなどで受けた修正</h3>' +
    form('destination', '<div class="sheet-form">' + input('postalCode', '郵便番号', d.postalCode, 'required maxlength="8"') +
      input('address', '住所', d.address, 'required maxlength="250"') + input('building', '建物名', d.building, 'maxlength="150"') +
      input('name', 'お届け先のお名前', d.name, 'required maxlength="150"') + input('phone', '電話番号', d.phone, 'required maxlength="40"') + '</div>') +
    form('delivery', '<div class="sheet-form">' + input('date', '到着希望日', delivery.date, 'type="date"') +
      '<label>時間帯<select name="time"><option value="">指定なし</option>' + slots.map(slot => '<option' +
        (slot === delivery.time ? ' selected' : '') + '>' + escapeHtml(slot) + '</option>').join('') + '</select></label></div>') +
    form('memo', '<textarea name="memo" rows="3" maxlength="2000" style="width:100%">' + escapeHtml(detail.current.memo || '') + '</textarea>');
  if (detail.history.length) {
    html += '<h3>直した記録</h3><ul>' + detail.history.slice().reverse().map(item => {
      const value = editable => ['destination', 'delivery', 'memo'].includes(item.field) && editable !== null ?
        welcartValueText(item.field, editable) : '';
      const route = welcartRoutes.find(([key]) => key === item.route)?.[1];
      return '<li style="white-space:pre-wrap">' + escapeHtml(new Date(item.at + 'Z').toLocaleString('ja-JP', {timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit',
        day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false}) + '（日本時間）　' + item.by + '　' +
        (welcartFixLabels[item.field] || item.field) + (route ? '（' + route + '）' : '') + (item.note ? '　' + item.note : '') +
        (['destination', 'delivery', 'memo'].includes(item.field) ? '\n' + (value(item.before) || 'なし') + '\n→ ' +
          (value(item.after) || 'Welcartの内容に戻す') : '')) + '</li>';
    }).join('') + '</ul>';
  }
  return html + '<p role="status" data-fix-status></p>';
}

function wireWelcartCorrections(dialog, order) {
  const section = dialog.querySelector('[data-welcart-fix]');
  const body = section.querySelector('[data-fix-body]');
  const url = '/welcart-intake/v1/orders';
  let detail;
  let busy = false;
  const options = extra => ({credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000), ...extra});

  async function load(message = '') {
    try {
      const response = await fetch(url + '?detail=' + encodeURIComponent(order.id), options());
      if (!response.ok) throw new Error();
      detail = (await response.json()).detail;
      body.innerHTML = welcartCorrectionHtml(detail);
      body.querySelector('[data-fix-status]').textContent = message;
    } catch {
      body.innerHTML = '<p role="status">読み込めませんでした。閉じてもう一度開いてください。</p>';
    }
  }

  async function send(payload, done) {
    if (busy) return;
    busy = true;
    for (const button of body.querySelectorAll('button')) button.disabled = true;
    let message = done;
    try {
      const response = await fetch(url, options({method: 'PUT', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({id: order.id, ...payload})}));
      if (response.status === 409) message = '別の操作で内容が変わりました。表示し直したので、確認してもう一度お願いします。';
      else if (response.status === 400) message = '入力内容を確認してください（郵便番号は 123-4567 の形です）。保存していません。';
      else if (!response.ok) message = '保存できませんでした。少し待ってもう一度お願いします。';
      // 入力の誤りは、打った内容を消さない。
      if (response.status === 400) body.querySelector('[data-fix-status]').textContent = message;
      else {
        // 「保存しました」と出る時点で、下の指示書も新しい内容にする。
        await state.reloadWelcart?.();
        const fresh = state.welcartOrders.find(item => item.id === order.id);
        if (fresh) dialog.querySelector('[data-welcart-detail-body]').innerHTML = welcartWorkOrder(fresh);
        await load(message);
      }
    } catch {
      body.querySelector('[data-fix-status]').textContent = '通信できませんでした。保存できたか、閉じて開き直して確認してください。';
    } finally {
      busy = false;
      for (const button of body.querySelectorAll('button')) button.disabled = false;
    }
  }

  body.addEventListener('click', event => {
    if (event.target.closest('[data-fix-apply]')) {
      const useWelcart = [...body.querySelectorAll('[name=use]:checked')].map(box => box.value);
      send({action: 'confirm', digest: detail.digest, useWelcart}, '反映しました。');
    } else if (event.target.closest('[data-fix-unstop]')) send({action: 'release'}, '停止を解除しました。');
  });
  body.addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    const field = form.dataset.fixEdit;
    const read = name => form.elements.namedItem(name).value.trim();
    const value = field === 'memo' ? read('memo') : field === 'delivery' ? {date: read('date') || null, time: read('time') || null} :
      {postalCode: read('postalCode'), name: read('name'), address: read('address'), building: read('building'), phone: read('phone')};
    send({action: 'edit', field, value, route: read('route'), note: read('note'), baseId: detail.baseId}, '保存しました。');
  });
  load();
}
