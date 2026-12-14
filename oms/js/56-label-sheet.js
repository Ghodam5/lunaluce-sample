// 面付け印刷。注文の入力欄を指定し、実寸でA4に配置する。
function labelSheetLayout(values, text, family) {
  const { cols, rows, width, height, left, top, gapX, gapY, size } = values;
  if (Object.values(values).some(x => !Number.isFinite(x) || x < 0) ||
    !Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1 || cols * rows > 300 ||
    width < 5 || height < 5 || size < 5 || size > 60 ||
    left + cols * width + (cols - 1) * gapX > 210.001 || top + rows * height + (rows - 1) * gapY > 297.001) {
    throw new Error('行・列、シールサイズ、余白と間隔がA4に収まるか確認してください。');
  }
  if (!PRINT_FONT_FAMILIES.includes(family)) throw new Error('実際に使うフォントを選んでください。');
  if (!text.length || text.length > 5000) throw new Error('印刷する文字が入った明細を選んでください（5,000枚まで）。');
  const per = cols * rows;
  const pages = [];
  for (let i = 0; i < text.length; i += per) {
    pages.push('<div class="sheet">' + text.slice(i, i + per).map(value => '<div class="label">' + escapeHtml(value) + '</div>').join('') + '</div>');
  }
  return { cols, rows, width, height, left, top, gapX, gapY, size, family, pages };
}

function openLabelSheet(orders) {
  const lines = orders.flatMap(order => order.lines);
  const fields = [...new Set(lines.flatMap(line => Object.entries(line.options || {})
    .filter(([, value]) => typeof value === 'string' && value.trim()).map(([key]) => key)))];
  const fonts = state.nameRules.fonts.filter(font => PRINT_FONT_FAMILIES.includes(font.family) && font.uses?.seal !== false);
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', 'A4シールの面付け印刷');
  const dimensions = [['cols','列',5,1],['rows','行',10,1],['width','幅 mm',36,5],['height','高さ mm',25,5],
    ['left','左余白 mm',7,0],['top','上余白 mm',10,0],['gapX','列の間隔 mm',4,0],['gapY','行の間隔 mm',3,0],['size','文字 pt',10,5]];
  dialog.innerHTML = '<h2>A4シールの面付け印刷</h2><form class="sheet-form"><label>印刷する入力欄<select name="field" required><option value="">選んでください</option>' +
    fields.map(field => '<option>' + escapeHtml(field) + '</option>').join('') + '</select></label><label>書体とフォント<select name="family" required><option value="">選んでください</option>' +
    fonts.map(font => '<option value="' + escapeHtml(font.family) + '">' + escapeHtml(font.name + ' — ' + font.family) + '</option>').join('') +
    '</select></label><label>枚数<select name="copies"><option value="quantity">明細の数量分</option><option value="line">明細ごとに1枚</option></select></label>' +
    dimensions.map(([key, name, value, min]) => '<label>' + name + '<input type="number" name="' + key + '" min="' + min + '" step="' + (['cols','rows'].includes(key) ? 1 : 0.1) + '" value="' + value + '" required></label>').join('') +
    '<p>用紙の実寸を入力してください。選んだ入力欄が空の明細は印刷しません。</p>' +
    '<div class="sheet-buttons"><button type="submit">プレビューして印刷</button><button type="button" data-sheet-close>閉じる</button></div>' +
    '<p role="status">' + (fonts.length ? '' : '「名入れの決まり → 書体」でシール用フォントを設定してください。') + '</p></form>';
  dialog.className = 'sheet-dialog';
  const form = dialog.querySelector('form');
  dialog.querySelector('[data-sheet-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const data = new FormData(form);
    const status = form.querySelector('[role="status"]');
    try {
      const text = [];
      for (const line of lines) {
        const value = line.options?.[data.get('field')];
        if (typeof value !== 'string' || !value.trim()) continue;
        const count = data.get('copies') === 'line' ? 1 : Number(line.quantity);
        if (!Number.isInteger(count) || count < 1 || count + text.length > 5000) throw new Error('枚数が不正か、5,000枚を超えています。');
        for (let i = 0; i < count; i += 1) text.push(value);
      }
      const layout = labelSheetLayout(Object.fromEntries(dimensions.map(([key]) => [key, Number(data.get(key))])), text, data.get('family'));
      const win = window.open('', '_blank');
      if (!win) throw new Error('印刷画面を開けません。ポップアップの許可を確認してください。');
      win.opener = null;
      const css = '@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;color:#172220;background:#edeae6;font-family:sans-serif}' +
        '.sheet{width:210mm;height:297mm;padding:' + layout.top + 'mm 0 0 ' + layout.left + 'mm;display:grid;align-content:start;justify-content:start;' +
        'grid-template-columns:repeat(' + layout.cols + ',' + layout.width + 'mm);grid-auto-rows:' + layout.height + 'mm;gap:' +
        layout.gapY + 'mm ' + layout.gapX + 'mm;break-after:page;background:white}.sheet:last-child{break-after:auto}' +
        '.label{padding:0.7mm;outline:1px dashed #a09d96;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere;display:grid;place-items:center;text-align:center;' +
        'font:' + layout.size + 'pt "' + layout.family + '",sans-serif}@media print{.label{outline:0}header{display:none}body{background:white}}';
      win.document.write('<!doctype html><html lang="ja"><meta charset="utf-8"><title>シール面付け</title><style>' + css +
        '</style><header><button type="button">印刷する</button><p>A4・倍率100%・余白なし。点線は画面の目安です。</p><p role="status"></p></header>' + layout.pages.join('') + '</html>');
      win.document.close();
      const labels = [...win.document.querySelectorAll('.label')];
      const controls = win.document.querySelector('button');
      const warn = win.document.querySelector('[role="status"]');
      controls.addEventListener('click', () => {
        if (labels.some(label => label.scrollHeight > label.clientHeight + 1 || label.scrollWidth > label.clientWidth + 1)) {
          warn.textContent = 'シールの枠に収まらない文字があります。文字サイズを小さくして作り直してください。';
          return;
        }
        win.print();
      });
      status.textContent = text.length + '枚・A4 ' + layout.pages.length + 'ページのプレビューを開きました。';
    } catch (error) { status.textContent = error.message; }
  });
  document.body.appendChild(dialog);
  dialog.showModal();
}
