// 面付け印刷。選択された注文から、指定した入力欄を用紙に実寸で配置する。
const PRINT_SHEET_PAPERS = {
  A4: [210, 297], A3: [297, 420], A5: [148, 210], 'B5（JIS）': [182, 257], Letter: [215.9, 279.4]
};
const PRINT_SHEET_TYPES = {
  seal: { label: 'シール', cols: 5, rows: 10, width: 36, height: 25, left: 7, top: 10, gapX: 4, gapY: 3, size: 10 },
  card: { label: 'サンクスカード', cols: 2, rows: 5, width: 91, height: 55, left: 12, top: 7, gapX: 4, gapY: 2, size: 12 }
};
const PRINT_SHEET_FIELDS = [
  ['cols', '列', 1], ['rows', '行', 1], ['size', '文字サイズ（pt）', 5],
  ['width', '1面の幅（mm）', 5], ['height', '1面の高さ（mm）', 5], ['left', '左余白（mm）', 0],
  ['top', '上余白（mm）', 0], ['gapX', '列の間隔（mm）', 0], ['gapY', '行の間隔（mm）', 0]
];
const PRINT_SHEET_BASIC_FONTS = {
  serif: { label: '標準の明朝', css: '"Yu Mincho","Hiragino Mincho ProN","Noto Serif JP",serif' },
  sans: { label: '標準のゴシック', css: '"Yu Gothic","Hiragino Sans",Meiryo,"Noto Sans JP",sans-serif' }
};

function printSheetFont(family) {
  if (Object.hasOwn(PRINT_SHEET_BASIC_FONTS, family)) return PRINT_SHEET_BASIC_FONTS[family].css;
  if (!PRINT_FONT_FAMILIES.includes(family)) throw new Error('書体を選んでください。');
  return '"' + family + '",' + PRINT_SHEET_BASIC_FONTS.sans.css;
}

function printSheetGeometry(values, paper) {
  if (!Object.hasOwn(PRINT_SHEET_PAPERS, paper)) throw new Error('用紙を選んでください。');
  const [paperWidth, paperHeight] = PRINT_SHEET_PAPERS[paper];
  const { cols, rows, width, height, left, top, gapX, gapY, size } = values;
  if (PRINT_SHEET_FIELDS.some(([key, , min]) => !Number.isFinite(values[key]) || values[key] < min) ||
    !Number.isInteger(cols) || !Number.isInteger(rows) || cols * rows > 300 || size > 60 ||
    left + cols * width + (cols - 1) * gapX > paperWidth + 0.00001 ||
    top + rows * height + (rows - 1) * gapY > paperHeight + 0.00001) {
    throw new Error('用紙に収まるように、列・行または「1面の寸法と余白」を調整してください。文字サイズは5〜60ptです。');
  }
  return [paperWidth, paperHeight];
}

function printSheetLayout(values, text, { paper, kind, family, heading }) {
  if (!Object.hasOwn(PRINT_SHEET_TYPES, kind)) throw new Error('印刷するものを選んでください。');
  const [paperWidth, paperHeight] = printSheetGeometry(values, paper);
  const { cols, rows, width, height, left, top, gapX, gapY, size } = values;
  const font = printSheetFont(family);
  if (!text.length) throw new Error('選んだ入力欄に文字が入っている明細がありません。');
  if (heading.length > 100) throw new Error('サンクスカードの見出しは100文字までです。');
  const perPage = cols * rows;
  const pageCount = Math.ceil(text.length / perPage);
  const title = PRINT_SHEET_TYPES[kind].label + 'の面付け';
  const pages = [];
  const cardHeading = kind === 'card' && heading.trim()
    ? '<span class="sheet-card-heading">' + escapeHtml(heading) + '</span>' : '';
  for (let i = 0; i < text.length; i += perPage) {
    const page = text.slice(i, i + perPage);
    const cells = page.map(value => '<div class="sheet-cell"><div class="sheet-copy">' + cardHeading +
      '<span>' + escapeHtml(value) + '</span></div></div>').join('');
    const unused = '<div class="sheet-cell is-empty" aria-hidden="true"></div>'.repeat(perPage - page.length);
    pages.push('<section class="print-sheet" aria-label="' + (pages.length + 1) + 'ページ目">' + cells + unused + '</section>');
  }
  const paperSize = paperWidth + 'mm ' + paperHeight + 'mm';
  const css = '@page{size:' + paperSize + ';margin:0}*{box-sizing:border-box}' +
    'body{margin:0;color:#172220;background:#edeae6;font:16px sans-serif}' +
    'header{position:sticky;top:0;z-index:1;background:#fff;border-bottom:1px solid #c7c4be;padding:14px 20px}' +
    'header h1{font-size:20px;margin:0 0 8px}header p{margin:6px 0}header button{padding:8px 14px;border:0;border-radius:6px;background:#20352e;color:#fff;font:inherit;cursor:pointer}' +
    'header button:disabled{opacity:.6;cursor:default}main{overflow:auto;padding:16px 0}' +
    '.print-sheet{width:' + paperWidth + 'mm;height:' + paperHeight + 'mm;margin:0 auto 16px;background:#fff;' +
    'padding:' + top + 'mm 0 0 ' + left + 'mm;display:grid;align-content:start;justify-content:start;' +
    'grid-template-columns:repeat(' + cols + ',' + width + 'mm);grid-template-rows:repeat(' + rows + ',' + height + 'mm);' +
    'gap:' + gapY + 'mm ' + gapX + 'mm;break-after:page}.print-sheet:last-child{break-after:auto}' +
    '.sheet-cell{padding:' + (kind === 'card' ? '2.5mm' : '0.7mm') + ';outline:1px dashed #95918a;overflow:hidden;' +
    'display:flex;flex-direction:column;justify-content:center;text-align:center;font:' + size + 'pt/1.25 ' + font + '}' +
    '.sheet-cell.is-empty{outline-color:#bcb8b0}.sheet-copy{flex:none;white-space:pre-wrap;overflow-wrap:anywhere}' +
    '.sheet-copy span{display:block}.sheet-card-heading{margin-bottom:.55em;font-size:1.12em;font-weight:bold}' +
    '@media print{header{display:none}body{background:#fff}main{overflow:visible;padding:0}' +
    '.print-sheet{width:auto;height:auto;margin:0;break-inside:avoid}.sheet-cell{outline:0}}';
  const html = '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + title + '</title><style>' + css + '</style><header><h1>' + title + '</h1>' +
    '<p>' + paper + '（' + paperWidth + ' × ' + paperHeight + 'mm）・' + cols + '列 × ' + rows + '行・' +
    text.length + '枚 / ' + pageCount + 'ページ</p><button type="button" disabled>印刷・PDFに保存</button>' +
    '<p>印刷は倍率100％、余白なし、ヘッダーとフッターをオフ。点線はプレビューの目安です。</p>' +
    '<p role="status" aria-live="polite"></p></header><main>' + pages.join('') + '</main></html>';
  return { html, pageCount };
}

const PRINT_SHEET_CONTENT = {
  combined: '名前と自由文（入力のある項目）',
  name: '名前だけ',
  message: '自由文だけ',
  other: '指定の文面だけ'
};

function printSheetFieldKind(label) {
  if (/^(?:名前|お名前|おなまえ|お名入れ|名入れ|名入れのお名前|新郎新婦のお名前)(?:[（(][^）)\r\n]+[）)])?(?:\s*※[0-9０-９]+文字まで)?$/.test(label)) {
    return 'name';
  }
  if (!/メッセージ[（(].*(?:選択|確認|同意|定型)/.test(label) && /^(?:自由文(?:をお選びの方)?|自由メッセージ|自由入力|メッセージ(?:本文)?)(?:[（(][^）)\r\n]+[）)])?$/.test(label)) {
    return 'message';
  }
  return '';
}

function printSheetLegacyContent(value) {
  const text = value.replace(/\r\n?/g, '\n');
  const header = /^([^：:\n]{1,200})[：:](.*)$/;
  const contact = /^(?:(?:お届け先|配送先|送付先|ご注文者|購入者|お客様)の?)?(?:住所|郵便番号|電話番号|電話|携帯番号|メールアドレス|メール|address|postal(?: code)?|phone|tel|e-?mail)$/i;
  const control = /確認|同意|料金|手数料|送料|選択|納期|お急ぎ|お届け|配送|表書き|デザイン|個以上|数量|四字熟語|生年月日|イニシャル|体重|身長|カラー|色|包装|のし|フォント|書体|書式|条件|サイズ|希望|刺繍受付版/;
  // The previous single-line checkout used a spaced full-width slash between labeled fields.
  const records = text.split('\n').flatMap(line => {
    const segments = line.split(/[ \t　]+／[ \t　]+/);
    const labels = segments.map(segment => header.exec(segment)?.[1].trim() || '');
    const startsWithMeasurement = /^(?:イニシャル|生年月日|体重|身長)/.test(labels[0]);
    return segments.length > 1 && startsWithMeasurement &&
      labels.every(label => printSheetFieldKind(label) || control.test(label) || contact.test(label)) ? segments : [line];
  });
  const parts = [];
  let current = null;
  let hasHeader = false;
  for (const record of records) {
    const field = header.exec(record);
    const label = field?.[1].trim() || '';
    const kind = printSheetFieldKind(label);
    if (kind) {
      current = { kind, text: field[2] };
      parts.push(current);
      hasHeader = true;
    } else if (contact.test(label) || control.test(label) || (field && !current && records.length === 1)) {
      current = null;
      hasHeader = true;
    } else if (current) {
      current.text += '\n' + record;
    }
  }
  if (!hasHeader && !records.some(record => header.test(record) || /^(?:確認した|同意した|同意する|同意して注文)(?:$|[。／/])/.test(record.trim()))) {
    parts.push({ kind: 'name', text });
  }
  return parts.filter(part => part.text.trim());
}

function printSheetLines(orders, { original = false } = {}) {
  return orders.flatMap(order => {
    if (order.printOnly === true) return order.lines;
    if (!Array.isArray(order.lines)) {
      const parts = [
        { kind: 'name', text: order.coupleNames }, { kind: 'message', text: order.headerMsg }
      ].filter(part => typeof part.text === 'string' && part.text.trim());
      return [{ quantity: order.qty, parts }];
    }
    return order.lines.map(line => {
      if (line.production && !original) return line.production;
      const options = line.options || {};
      const saved = options['名入れのお名前'];
      const compound = typeof saved === 'string' && saved.trim() ? saved : line.personalization;
      const parts = Object.entries(options)
        .filter(([key, value]) => key !== '名入れのお名前' && typeof value === 'string' && value.trim())
        .map(([key, text]) => ({ kind: printSheetFieldKind(key.trim()), text }))
        .filter(part => part.kind);
      if (typeof compound === 'string' && compound.trim()) {
        // Managed embroidery stores the raw input with a version, but the snapshot has no mode.
        const legacy = typeof options['刺繍受付版'] === 'string' && /^[a-f0-9]{16}$/.test(options['刺繍受付版'])
          ? [{ kind: 'other', text: compound }] : printSheetLegacyContent(compound);
        const standaloneKinds = new Set(parts.map(part => part.kind));
        parts.push(...legacy.filter(part => !standaloneKinds.has(part.kind)));
      }
      return { quantity: line.quantity, parts };
    });
  });
}

function printSheetText(line, field) {
  const kinds = field === 'combined' ? ['name', 'message', 'other'] : [field];
  return kinds.flatMap(kind => line.parts.filter(part => part.kind === kind).map(part => part.text)).join('\n');
}

function printSheetCopies(lines, field, copies) {
  const text = [];
  for (const line of lines) {
    const value = printSheetText(line, field);
    if (!value) continue;
    const count = copies === 'line' ? 1 : Number(line.quantity);
    if (!Number.isInteger(count) || count < 1 || count + text.length > 5000) {
      throw new Error('印刷枚数は1〜5,000枚です。選んだ注文と枚数の指定を見直してください。');
    }
    for (let i = 0; i < count; i += 1) text.push(value);
  }
  return text;
}

function openPrintSheetWindow() {
  const win = window.open('', '_blank');
  if (!win) throw new Error('プレビューを開けません。ポップアップの許可を確認してください。');
  win.opener = null;
  return win;
}

function printSheetPreview(layout, win = openPrintSheetWindow(), refresh, notice = '') {
  win.document.open();
  win.document.write(layout.html);
  win.document.close();
  const controls = win.document.querySelector('button');
  const status = win.document.querySelector('[role="status"]');
  let checking = false;
  let invalid = false;
  if (refresh) {
    // Also keep browser-menu/Ctrl+P printing blank until the OMS button authorizes this print.
    // This is a UI safeguard, not revocation of a PDF or text already delivered.
    const guard = win.document.createElement('style');
    guard.textContent = '@media print{body:not(.oms-print-authorized) main{display:none!important}}';
    win.document.head.appendChild(guard);
  }
  function invalidate(message) {
    invalid = true;
    win.document.querySelector('main').replaceChildren();
    status.textContent = message + ' プレビューを開き直してください。';
    controls.disabled = true;
  }
  function authorizedPrint() {
    const body = win.document.body;
    body.classList.add('oms-print-authorized');
    try { win.print(); } finally { body.classList.remove('oms-print-authorized'); }
  }
  function checkFit() {
    if (invalid || checking) return false;
    const cells = [...win.document.querySelectorAll('.sheet-cell:not(.is-empty)')];
    const overflowing = cells.findIndex(cell => {
      const style = win.getComputedStyle(cell);
      const availableHeight = cell.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const copy = cell.firstElementChild;
      return copy.getBoundingClientRect().height > availableHeight + 1 || copy.scrollWidth > copy.clientWidth + 1;
    });
    status.textContent = overflowing < 0 ? notice :
      (overflowing + 1) + '枚目の文字が枠に収まりません。文字サイズまたは1面の寸法を調整して、プレビューを開き直してください。';
    controls.disabled = overflowing >= 0;
    return !controls.disabled;
  }
  win.document.fonts.ready.then(checkFit);
  controls.addEventListener('click', async () => {
    if (!checkFit()) return;
    if (!refresh) {
      win.print();
      return;
    }
    checking = true;
    controls.disabled = true;
    status.textContent = '注文の最新内容を確認しています。';
    try {
      const updated = await refresh();
      if (updated) {
        printSheetPreview(updated, win, refresh, '制作内容が更新されました。表示を確認してから印刷してください。');
        return;
      }
      checking = false;
      if (checkFit()) authorizedPrint();
    } catch (error) {
      checking = false;
      invalidate(error.message);
    }
  });
}

const PRINT_SHEET_PRESET_KEY = 'luna-oms-print-sheet-v1:';
const PRINT_SHEET_PRESET_ID = /^(?:previous|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;

function validatePrintSheetPreset(kind, settings) {
  if (!Object.hasOwn(PRINT_SHEET_TYPES, kind) || !settings?.values ||
    !Object.hasOwn(PRINT_SHEET_CONTENT, settings.field) ||
    !['quantity', 'line'].includes(settings.copies) || typeof settings.heading !== 'string' ||
    settings.heading.length > 100) {
    throw new Error('書体、用紙、印刷する内容、枚数の設定を確認してください。');
  }
  printSheetGeometry(settings.values, settings.paper);
  printSheetFont(settings.family);
  return {
    paper: settings.paper, family: settings.family, field: settings.field, copies: settings.copies,
    heading: kind === 'card' ? settings.heading : '',
    values: Object.fromEntries(PRINT_SHEET_FIELDS.map(([key]) => [key, settings.values[key]]))
  };
}

function readBrowserPrintPreset(kind) {
  try {
    const saved = JSON.parse(localStorage.getItem(PRINT_SHEET_PRESET_KEY + kind) || 'null');
    return saved ? validatePrintSheetPreset(kind, saved) : null;
  } catch (error) {
    return null;
  }
}


async function requestPrintPresets(update, scope = 'personal') {
  const request = { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(8000) };
  if (update) {
    request.method = 'POST';
    request.headers = { 'Content-Type': 'application/json' };
    request.body = JSON.stringify(update);
  }
  const response = await fetch('/work-api/print-presets?format=named' + (scope === 'team' ? '&scope=team' : ''), request);
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok || !payload.presets) {
    throw new Error(payload?.error || 'OMSの印刷設定を読み書きできません。');
  }
  if (scope === 'team' && payload.scope !== 'team') {
    throw new Error('みんなの用紙設定を読み込めません。');
  }
  const presets = { management: payload.management ? {} : null, writable: scope === 'personal' || payload.writable === true };
  for (const kind of Object.keys(PRINT_SHEET_TYPES)) {
    const parseRecords = records => {
      if (!Array.isArray(records)) {
        throw new Error('OMSに保存した印刷設定を読めません。');
      }
      return records.map(record => {
        if (!PRINT_SHEET_PRESET_ID.test(record?.id) || typeof record?.name !== 'string' ||
            !record.name.trim() || typeof record.revision !== 'string' || !/^[a-f0-9-]{36}$/.test(record.revision)) {
          throw new Error('OMSに保存した印刷設定を読めません。');
        }
        return { id: record.id, name: record.name, revision: record.revision, settings: validatePrintSheetPreset(kind, record.settings) };
      });
    };
    presets[kind] = parseRecords(payload.presets[kind]);
    if (presets.management) {
      const management = payload.management[kind];
      const preferred = presets[kind].some(record => record.id === management?.preferred) ? management.preferred : null;
      presets.management[kind] = { preferred, archived: parseRecords(management?.archived),
        initialized: management?.initialized === true };
    }
  }
  return presets;
}

function openLabelSheet(orders, initialKind = 'seal') {
  let lines = printSheetLines(orders);
  const assigned = orders.every(order => order.printOnly);
  const imported = orders.every(order => Array.isArray(order.lines) && typeof order.number === 'string');
  if (orders.some(order => order.printOnly) && !assigned) {
    showToast('担当注文と通常注文を同時に印刷できません。選び直してください。');
    return;
  }
  const stopped = orders.find(order => welcartMakingStops(order).length);
  if (stopped) {
    showToast('注文 ' + stopped.number + ' は作らないでください：' + welcartMakingStops(stopped).join('／'));
    return;
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-dialog';
  dialog.setAttribute('aria-label', 'シール・サンクスカードの面付け印刷');
  const options = (values, labelFor) => values.map(value =>
    '<option value="' + escapeHtml(value) + '">' + escapeHtml(labelFor(value)) + '</option>').join('');
  const inputs = (settings) => settings.map(([key, name, min]) =>
    '<label>' + name + '<input type="number" name="' + key + '" min="' + min +
    '" step="' + (key === 'cols' || key === 'rows' ? 1 : 0.1) + '" required></label>').join('');
  dialog.innerHTML = '<h2>シール・サンクスカードの面付け印刷</h2><p>選択中の注文 ' + orders.length + '件</p>' +
    '<form class="sheet-form"><div class="sheet-presets"><label>印刷するもの<select name="kind">' +
    options(Object.keys(PRINT_SHEET_TYPES), kind => PRINT_SHEET_TYPES[kind].label) + '</select></label>' +
    '<label data-sheet-scope hidden>設定の範囲<select name="scope"><option value="team">みんなの設定</option>' +
    '<option value="personal" selected>自分の設定</option></select></label>' +
    '<label data-sheet-preset-picker>使う用紙設定<select name="preset"></select></label></div>' +
    '<label>用紙サイズ<select name="paper">' + options(Object.keys(PRINT_SHEET_PAPERS),
      paper => paper + '（' + PRINT_SHEET_PAPERS[paper].join(' × ') + 'mm）') + '</select></label>' +
    '<label>書体<select name="family" required></select></label>' +
    '<label>印刷する内容<select name="field" required>' +
    options(Object.keys(PRINT_SHEET_CONTENT), field => PRINT_SHEET_CONTENT[field]) + '</select></label>' +
    '<label>枚数<select name="copies"><option value="quantity">明細の数量分</option><option value="line">明細ごとに1枚</option></select></label>' +
    inputs(PRINT_SHEET_FIELDS.slice(0, 3)) +
    '<label data-sheet-heading hidden>カード共通の見出し<input name="heading" value="THANK YOU" maxlength="100"></label>' +
    '<details><summary>1面の寸法と余白</summary><div class="sheet-dimensions">' + inputs(PRINT_SHEET_FIELDS.slice(3)) + '</div></details>' +
    '<p>確認文や選択条件は印刷しません。選んだ内容が空の明細は省きます。<br><span data-sheet-count aria-live="polite"></span></p>' +
    '<details class="sheet-save-panel"><summary>用紙設定を保存・管理</summary>' +
    '<p data-sheet-shared-note hidden>みんなの設定は管理者が保存しています。担当者はこの設定を選んで印刷できます。</p>' +
    '<div class="sheet-buttons" data-sheet-import-box hidden>' +
    '<button type="button" data-sheet-import>自分の設定を共通へ引き継ぐ</button></div>' +
    '<div data-sheet-save-choices>' +
    '<div class="sheet-new-preset"><label>新しい設定名<input name="presetName" maxlength="60" placeholder="例　A4 マットシール"></label>' +
    '<button type="button" data-sheet-add>名前を付けて追加</button></div></div>' +
    '<div class="sheet-buttons"><button type="button" data-sheet-save>選択中の設定を上書き</button>' +
    '<button type="button" data-sheet-load>OMSから設定を読み直す</button>' +
    '<button type="button" data-sheet-migrate hidden>このブラウザの設定を引き継ぐ</button></div>' +
    '<section class="sheet-manage-preset" data-sheet-manage hidden aria-label="選択中の用紙設定">' +
    '<div class="sheet-new-preset"><label>選択中の設定名<input name="renamePreset" maxlength="60"></label>' +
    '<button type="button" data-sheet-rename>名前を変更</button></div>' +
    '<div class="sheet-buttons"><button type="button" data-sheet-prefer>最初に表示する</button>' +
    '<button type="button" data-sheet-delete>一覧から削除</button></div>' +
    '<div class="sheet-delete-confirm" data-sheet-delete-confirm hidden>' +
    '<p data-sheet-delete-note></p><div class="sheet-buttons">' +
    '<button type="button" data-sheet-delete-yes>削除する</button><button type="button" data-sheet-delete-no>戻る</button>' +
    '</div></div></section>' +
    '<div class="sheet-new-preset sheet-manage-preset" data-sheet-recovery hidden>' +
    '<label>削除した設定<select name="archivedPreset"></select></label><button type="button" data-sheet-restore>一覧に戻す</button></div>' +
    '</details>' +
    (state.me?.role === 'admin' && orders.every(order => Array.isArray(order.lines) && !order.printOnly) ?
      '<details class="sheet-save-panel" data-sheet-assignment><summary>担当作業員を設定</summary>' +
      '<p>ここで担当を登録すると、作業員が受注一覧から選んで印刷できます。</p>' +
      '<p data-sheet-assignment-note aria-live="polite"></p>' +
      '<div class="sheet-new-preset"><label>担当作業員<select name="printWorker"></select></label>' +
      '<button type="button" data-sheet-assign disabled>担当を登録</button></div>' +
      '<div class="sheet-buttons"><button type="button" data-sheet-release disabled>選択中の注文の担当を解除</button></div></details>' : '') +
    '<div class="sheet-buttons"><button type="submit">プレビューを開く</button>' +
    '<button type="button" data-sheet-close>閉じる</button></div>' +
    '<p role="status"></p></form>';
  const form = dialog.querySelector('form');
  const controls = form.elements;
  const status = form.querySelector('[role="status"]');


  const loadButton = form.querySelector('[data-sheet-load]');
  const saveButton = form.querySelector('[data-sheet-save]');
  const addButton = form.querySelector('[data-sheet-add]');
  const migrateButton = form.querySelector('[data-sheet-migrate]');
  const manage = form.querySelector('[data-sheet-manage]');
  const recovery = form.querySelector('[data-sheet-recovery]');
  const renameButton = form.querySelector('[data-sheet-rename]');
  const preferButton = form.querySelector('[data-sheet-prefer]');
  const deleteButton = form.querySelector('[data-sheet-delete]');
  const deleteConfirm = form.querySelector('[data-sheet-delete-confirm]');
  const deleteYes = form.querySelector('[data-sheet-delete-yes]');
  const deleteNo = form.querySelector('[data-sheet-delete-no]');
  const restoreButton = form.querySelector('[data-sheet-restore]');
  const importButton = form.querySelector('[data-sheet-import]');
  const assignmentPanel = form.querySelector('[data-sheet-assignment]');
  const assignButton = form.querySelector('[data-sheet-assign]');
  const releaseButton = form.querySelector('[data-sheet-release]');
  const assignmentNote = form.querySelector('[data-sheet-assignment-note]');
  const editable = form.querySelectorAll('input, select');
  const libraries = { personal: null, team: null };
  const ready = { personal: false, team: false };
  let busy = false;
  let pendingAddition;
  let assignmentState;

  const scope = () => controls.scope.value;
  const currentLibrary = () => libraries[scope()];
  const canWrite = () => !!currentLibrary()?.writable && ready[scope()];
  const presetsForKind = () => currentLibrary()?.[controls.kind.value] || [];
  const selectedPreset = () => presetsForKind().find(record => record.id === controls.preset.value);
  const management = () => currentLibrary()?.management?.[controls.kind.value];

  function readSettings() {
    const data = new FormData(form);
    const { paper, family, field, copies, heading } = Object.fromEntries(data);
    const values = Object.fromEntries(PRINT_SHEET_FIELDS.map(([key]) => {
      const value = data.get(key);
      return [key, value === '' || value === null ? NaN : Number(value)];
    }));
    return { paper, family, field, copies, heading, values };
  }

  function updateCount() {
    const matching = lines.filter(line => printSheetText(line, controls.field.value));
    const skipped = lines.length - matching.length;
    const count = controls.copies.value === 'line' ? matching.length :
      matching.reduce((sum, line) => sum + Number(line.quantity), 0);
    form.querySelector('[data-sheet-count]').textContent = matching.length
      ? '印刷対象 ' + matching.length + '明細・' + count + '枚' + (skipped ? '（指定した内容がない明細 ' + skipped + '件）' : '')
      : '選んだ注文で印刷できる内容が見つかりません。名入れ詳細を確認してください。';
    form.querySelector('button[type="submit"]').disabled = busy || !matching.length;
  }


  function updateActions() {
    const kind = controls.kind.value;
    const saved = selectedPreset();
    const data = management();
    const shared = scope() === 'team';
    const writable = canWrite();
    const hasTeam = !!libraries.team && (libraries.team.writable || Object.keys(PRINT_SHEET_TYPES).some(key => libraries.team[key].length));
    form.querySelector('[data-sheet-scope]').hidden = !hasTeam;
    form.querySelector('.sheet-presets').classList.toggle('has-scope', hasTeam);
    form.querySelector('[data-sheet-shared-note]').hidden = !shared || !!libraries.team?.writable;
    form.querySelector('[data-sheet-save-choices]').hidden = shared && !libraries.team?.writable;
    form.querySelector('[data-sheet-import-box]').hidden = !shared || !writable || data?.initialized ||
      !libraries.personal?.[kind].length;
    importButton.disabled = busy;
    if (assignmentPanel) {
      controls.printWorker.disabled = busy || !assignmentState;
      assignButton.disabled = busy || !assignmentState || !controls.printWorker.value;
      releaseButton.disabled = busy || !assignmentState?.assignments.some(order => order.worker);
    }
    loadButton.disabled = busy;
    saveButton.hidden = shared && !libraries.team?.writable;
    saveButton.disabled = busy || !writable || !saved;
    addButton.disabled = busy || !writable;
    controls.preset.disabled = busy || !presetsForKind().length;
    migrateButton.hidden = shared || !writable || !!presetsForKind().length || !!data?.archived.length || !readBrowserPrintPreset(kind);
    migrateButton.disabled = busy;
    manage.hidden = !data || !saved || !writable;
    recovery.hidden = !data?.archived.length || !writable;
    const isPreferred = !!saved && data?.preferred === saved.id;
    renameButton.disabled = deleteButton.disabled = deleteYes.disabled = busy || !writable || !saved;
    restoreButton.disabled = busy || !writable;
    preferButton.disabled = busy || !writable || !saved || isPreferred;
    preferButton.textContent = isPreferred ? '最初に表示する設定です' : '最初に表示する';
  }

  function setBusy(value) {
    busy = value;
    editable.forEach(control => { control.disabled = value; });
    form.setAttribute('aria-busy', String(value));
    updateCount();
    updateActions();
  }

  function showPresets(id) {
    const preferred = management()?.preferred;
    const first = presetsForKind().find(record => record.id === preferred);
    const list = first ? [first, ...presetsForKind().filter(record => record !== first)] : presetsForKind();
    controls.preset.replaceChildren(...list.map(record => new Option(
      record.name + (record.id === preferred ? '（最初に表示）' : '') + '  ｜  ' +
        record.settings.paper + '・' + record.settings.values.cols + '列×' +
        record.settings.values.rows + '行', record.id)));
    controls.archivedPreset.replaceChildren(...(management()?.archived || []).map(record =>
      new Option(record.name, record.id)));
    if (!list.length) controls.preset.add(new Option('保存された用紙設定なし', ''));
    controls.preset.value = list.some(record => record.id === id) ? id : list[0]?.id || '';
    applyPreset();
  }

  function applyPreset() {
    const kind = controls.kind.value;
    const saved = selectedPreset();
    deleteConfirm.hidden = true;
    controls.renamePreset.value = saved?.name || '';
    const settings = saved?.settings || {
      paper: 'A4', family: 'serif', field: 'combined', copies: 'quantity',
      heading: kind === 'card' ? 'THANK YOU' : '', values: PRINT_SHEET_TYPES[kind]
    };
    const fonts = state.nameRules.fonts.filter(font =>
      PRINT_FONT_FAMILIES.includes(font.family) && font.uses?.[kind] !== false);
    controls.family.innerHTML = options(Object.keys(PRINT_SHEET_BASIC_FONTS), key => PRINT_SHEET_BASIC_FONTS[key].label) +
      fonts.map(font => '<option value="' + escapeHtml(font.family) + '">' +
        escapeHtml(font.name + ' — ' + font.family) + '</option>').join('');
    if (![...controls.family.options].some(option => option.value === settings.family)) {
      controls.family.add(new Option('保存済み — ' + settings.family, settings.family));
    }
    for (const key of ['paper', 'family', 'field', 'copies', 'heading']) {
      controls[key].value = settings[key];
    }
    PRINT_SHEET_FIELDS.forEach(([key]) => { controls[key].value = settings.values[key]; });
    dialog.querySelector('[data-sheet-heading]').hidden = kind !== 'card';
    updateActions();
    updateCount();
    status.textContent = saved ? '「' + saved.name + '」を読み込みました。' : '';
  }

  async function refreshPresets(showEmpty) {
    const id = controls.preset.value;
    setBusy(true);
    status.textContent = 'OMSの印刷設定を読み込んでいます。';
    try {
      const keys = ['personal', 'team'];
      const results = await Promise.allSettled(keys.map(key => requestPrintPresets(null, key)));
      results.forEach((result, index) => {
        const key = keys[index];
        ready[key] = result.status === 'fulfilled';
        if (ready[key]) libraries[key] = result.value;
      });
      if (!showEmpty && libraries.team?.[controls.kind.value].length) controls.scope.value = 'team';
      showPresets(showEmpty ? id : undefined);
      const failed = results.find(result => result.status === 'rejected');
      if (failed) status.textContent = failed.reason.message;
      else if (showEmpty && !presetsForKind().length) status.textContent = 'この種類の設定はOMSにまだ保存されていません。';
    } finally { setBusy(false); }
  }

  async function storePreset(settings, mode) {
    const kind = controls.kind.value;
    const selectedScope = scope();
    try {
      const cleaned = validatePrintSheetPreset(kind, settings);
      const migrate = mode === 'migrate';
      const saved = selectedPreset();
      const name = migrate ? cleaned.paper + '・' + cleaned.values.cols + '列×' + cleaned.values.rows + '行（引き継ぎ）' :
        mode === 'update' ? saved.name : controls.presetName.value.trim();
      if (!name) {
        status.textContent = '新しい設定名を入力してください。';
        controls.presetName.focus();
        return;
      }
      const key = selectedScope + ':' + kind + ':' + name;
      if (mode !== 'update' && pendingAddition?.key !== key) pendingAddition = { key, id: crypto.randomUUID() };
      const id = mode === 'update' ? saved.id : pendingAddition.id;
      setBusy(true);
      status.textContent = '印刷設定をOMSに保存しています。';
      libraries[selectedScope] = await requestPrintPresets({ kind, id, name, revision: mode === 'update' ? saved.revision : null,
        requireEmpty: migrate, settings: cleaned }, selectedScope);
      if (mode !== 'update') {
        pendingAddition = null;
        controls.presetName.value = '';
      }
      showPresets(id);
      status.textContent = '「' + name + '」を' + (migrate ? 'ブラウザからOMSに引き継ぎました。' : 'OMSに保存しました。');
    } catch (error) {
      status.textContent = error.message;
    } finally { setBusy(false); }
  }

  async function managePreset(action, record, extra, message) {
    if (!record || !canWrite() || busy) return;
    const kind = controls.kind.value;
    const selectedScope = scope();
    setBusy(true);
    status.textContent = '用紙設定を更新しています。';
    try {
      libraries[selectedScope] = await requestPrintPresets({ kind, action, id: record.id, revision: record.revision, ...extra }, selectedScope);
      showPresets(action === 'archive' ? undefined : record.id);
      status.textContent = message;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      setBusy(false);
    }
  }

  form.addEventListener('input', () => { status.textContent = ''; });
  async function readAssignments() {
    const numbers = orders.map(order => order.number).join(',');
    assignmentState = await workApi('GET', '/print-assignments?orders=' + encodeURIComponent(numbers));
    const { assignments, workers } = assignmentState;
    const assigned = new Set(assignments.map(order => order.worker));
    const uniform = assigned.size === 1 ? assignments[0].worker : null;
    controls.printWorker.replaceChildren(new Option('作業員を選ぶ', ''), ...workers.map(worker =>
      new Option(worker.display + '（' + worker.name + '）', worker.name)));
    controls.printWorker.value = workers.some(worker => worker.name === uniform) ? uniform : '';
    assignmentNote.textContent = assignments.some(order => order.needsRefresh) ?
      '明細が更新されています。担当をもう一度登録してください。' : uniform ?
      '現在の担当は「' + (workers.find(worker => worker.name === uniform)?.display || uniform) + '」です。' :
      assigned.size > 1 ? '選んだ注文の担当設定はそれぞれ異なります。' : '選んだ注文には担当が登録されていません。';
  }
  assignmentPanel?.addEventListener('toggle', async () => {
    if (!assignmentPanel.open || busy) return;
    setBusy(true);
    assignmentNote.textContent = '担当を読み込んでいます。';
    try { await readAssignments(); }
    catch (error) {
      assignmentState = null;
      assignmentNote.textContent = error.message;
    } finally { setBusy(false); }
  });
  controls.printWorker?.addEventListener('change', updateActions);
  async function changeAssignment(action) {
    if (!assignmentState || busy) return;
    setBusy(true);
    try {
      const result = await workApi('POST', '/print-assignments', {
        action, worker: controls.printWorker.value, expected: assignmentState.assignments,
        orders: action === 'assign' ? orders.map(order => ({ number: order.number, lineIds: order.lines.map(line => String(line.id)),
          lines: printSheetLines([order], { original: true }) })) : []
      });
      await readAssignments();
      status.textContent = result.count + '件の注文の担当を' + (action === 'assign' ? '登録しました。' : '解除しました。');
    } catch (error) {
      status.textContent = error.message;
    } finally {
      setBusy(false);
    }
  }
  assignButton?.addEventListener('click', () => changeAssignment('assign'));
  releaseButton?.addEventListener('click', () => changeAssignment('release'));
  controls.field.addEventListener('change', updateCount);
  controls.copies.addEventListener('change', updateCount);
  controls.kind.addEventListener('change', () => {
    controls.presetName.value = '';
    showPresets();
  });
  controls.scope.addEventListener('change', () => {
    controls.presetName.value = '';
    showPresets();
  });
  importButton.addEventListener('click', async () => {
    if (scope() !== 'team' || !canWrite() || busy) return;
    setBusy(true);
    try {
      libraries.team = await requestPrintPresets({ kind: controls.kind.value, revision: null, action: 'import' }, 'team');
      showPresets();
      status.textContent = '自分の用紙設定と最初に表示する設定を、みんなの設定へ引き継ぎました。';
    } catch (error) {
      status.textContent = error.message;
    } finally { setBusy(false); }
  });
  controls.preset.addEventListener('change', applyPreset);
  renameButton.addEventListener('click', () => {
    const name = controls.renamePreset.value.trim();
    if (!name) {
      status.textContent = '変更後の設定名を入力してください。';
      controls.renamePreset.focus();
      return;
    }
    managePreset('rename', selectedPreset(), { name }, '設定名を「' + name + '」に変更しました。');
  });
  controls.renamePreset.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    renameButton.click();
  });
  preferButton.addEventListener('click', () => {
    const saved = selectedPreset();
    if (saved) managePreset('prefer', saved, { expectedPreferred: management().preferred },
      '「' + saved.name + '」を最初に表示する設定にしました。');
  });
  deleteButton.addEventListener('click', () => {
    const saved = selectedPreset();
    if (!saved) return;
    form.querySelector('[data-sheet-delete-note]').textContent =
      '「' + saved.name + '」を用紙設定の一覧から削除します。削除した設定は一覧に戻せます。';
    deleteConfirm.hidden = false;
    deleteNo.focus();
  });
  deleteNo.addEventListener('click', () => {
    deleteConfirm.hidden = true;
    deleteButton.focus();
  });
  deleteYes.addEventListener('click', () => {
    const saved = selectedPreset();
    if (saved) managePreset('archive', saved, {}, '「' + saved.name + '」を一覧から削除しました。');
  });
  restoreButton.addEventListener('click', () => {
    const saved = management()?.archived.find(record => record.id === controls.archivedPreset.value);
    if (saved) managePreset('restore', saved, {}, '「' + saved.name + '」を一覧に戻しました。');
  });
  controls.presetName.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addButton.click();
  });
  loadButton.addEventListener('click', () => refreshPresets(true));
  migrateButton.addEventListener('click', () => {
    const previous = readBrowserPrintPreset(controls.kind.value);
    if (previous) storePreset(previous, 'migrate');
  });
  function saveFromForm(mode) {
    if (!form.checkValidity()) {
      const details = form.querySelector(':invalid')?.closest('details');
      if (details) details.open = true;
      form.reportValidity();
      return;
    }
    storePreset(readSettings(), mode);
  }
  saveButton.addEventListener('click', () => saveFromForm('update'));
  addButton.addEventListener('click', () => saveFromForm('add'));
  controls.kind.value = initialKind;
  showPresets();

  dialog.querySelector('[data-sheet-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const { values, ...settings } = readSettings();
    const kind = controls.kind.value;
    const layoutFor = list => printSheetLayout(values, printSheetCopies(list, settings.field, settings.copies), { ...settings, kind });
    let win;
    try {
      let refresh;
      if (assigned || imported) {
        win = openPrintSheetWindow();
        setBusy(true);
        status.textContent = '担当注文の最新内容を確認しています。';
        const numbers = orders.map(order => order.number);
        const stopIfHeld = list => {
          const held = list.find(order => welcartMakingStops(order).length);
          if (held) throw new Error('注文 ' + held.number + ' は作らないでください：' + welcartMakingStops(held).join('／'));
        };
        const fetchLines = async () => {
          if (!assigned) {
            const fresh = await freshWelcartOrders(orders);
            stopIfHeld(fresh.map(order => state.welcartOrders.find(item => item.number === order.number) || order));
            return printSheetLines(fresh);
          }
          const { orders: current } = await workApi('GET', '/print-assignments');
          const available = new Map(current.map(order => [order.number, order]));
          if (numbers.some(number => !available.has(number))) {
            throw new Error('担当注文が変わりました。受注一覧から選び直してください。');
          }
          const latest = numbers.map(number => available.get(number));
          stopIfHeld(await loadWelcartHolds(latest));
          return printSheetLines(latest);
        };
        lines = await fetchLines();
        let signature = JSON.stringify(lines);
        refresh = async () => {
          const latest = await fetchLines();
          const next = JSON.stringify(latest);
          if (next === signature) return null;
          const layout = layoutFor(latest);
          signature = next;
          return layout;
        };
      }
      const text = printSheetCopies(lines, settings.field, settings.copies);
      const layout = printSheetLayout(values, text, { ...settings, kind });
      printSheetPreview(layout, win, refresh);
      status.textContent = text.length + '枚・' + layout.pageCount + 'ページのプレビューを開きました。';
    } catch (error) {
      win?.close();
      status.textContent = error.message;
    } finally {
      if (assigned || imported) setBusy(false);
    }
  });
  document.body.appendChild(dialog);
  dialog.showModal();
  refreshPresets(false);
}
