// B2クラウドのカスタム取込みパターン用CSVと発行済CSVの照合。
function b2TrackingRows(text, orderNumbers) {
  const rows = voiceParseCsv(text);
  const normalize = value => String(value || '').trim().replace(/^\uFEFF/, '').normalize('NFKC');
  const header = (rows.shift() || []).map(normalize);
  const orderIndex = header.indexOf('お客様管理番号');
  const trackingIndex = header.findIndex(label => ['送り状番号', '伝票番号', 'お問い合わせ番号'].includes(label));
  if (orderIndex < 0 || trackingIndex < 0) throw new Error('「お客様管理番号」と「送り状番号」を含む発行済CSVを選んでください。');
  const tracking = new Map();
  const unmatched = new Set();
  const trackingOwners = new Map();
  for (const row of rows) {
    const order = normalize(row[orderIndex]);
    const number = normalize(row[trackingIndex]).replace(/[-\s]/g, '');
    if (!order && !number) continue;
    if (!orderNumbers.has(order)) { unmatched.add(order); continue; }
    if (!/^\d{12}$/.test(number)) throw new Error('注文 ' + order + ' の送り状番号を確認してください。');
    if (trackingOwners.has(number) && trackingOwners.get(number) !== order) throw new Error('異なる注文に同じ送り状番号があります。');
    trackingOwners.set(number, order);
    if (!tracking.has(order)) tracking.set(order, new Set());
    tracking.get(order).add(number);
  }
  return { tracking, unmatched, missing: [...orderNumbers].filter(order => !tracking.has(order)) };
}

async function b2ReadCsv(file) {
  if (file.size > 5000000) throw new Error('5MB以内の発行済CSVを選んでください。');
  const data = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', {fatal:true}).decode(data);
  } catch {
    return new TextDecoder('shift_jis', {fatal:true}).decode(data);
  }
}

function attachB2Tracking(host, orders) {
  const input = host.querySelector('[data-b2-tracking]');
  const result = host.querySelector('[data-b2-result]');
  const download = host.querySelector('[data-b2-tracking-download]');
  const orderNumbers = new Set(orders.map(order => order.number));
  let matches = [];
  let generation = 0;
  input.addEventListener('change', async () => {
    const ticket = ++generation;
    download.hidden = true;
    matches = [];
    if (!input.files[0]) { result.replaceChildren(); return; }
    try {
      const data = b2TrackingRows(await b2ReadCsv(input.files[0]), orderNumbers);
      if (ticket !== generation) return;
      matches = [...data.tracking.entries()].flatMap(([order, numbers]) => [...numbers].map(number => [order, number]));
      const list = document.createElement('ul');
      for (const [order, number] of matches) {
        const li = document.createElement('li');
        li.textContent = order + '　' + number;
        list.append(li);
      }
      result.replaceChildren(document.createTextNode('照合済み ' + data.tracking.size + '件。対象外 ' + data.unmatched.size +
        '件。未照合 ' + data.missing.length + '件。' + (data.missing.length ? '（' + data.missing.join('、') + '）' : '')), list);
      download.hidden = matches.length === 0;
    } catch (error) { if (ticket === generation) result.textContent = error.message; }
  });
  download.addEventListener('click', () => {
    if (!matches.length || piiHidden()) return;
    const quote = value => '"' + String(value).replace(/"/g, '""') + '"';
    const rows = [['お客様管理番号', '送り状番号'], ...matches];
    downloadOrderCsv(rows.map(row => row.map(quote).join(',')).join('\r\n') + '\r\n', 'yamato-b2-tracking-matched.csv');
  });
}
