// Apply to the verified Hostinger QA checkout files before uploading them.
const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv[2];
if (!dir) throw Error('Usage: node patch-brown-embroidery.cjs <qa-checkout-directory>');
function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) throw Error('Unexpected source near: ' + from.slice(0, 140));
  return text.replace(from, () => to);
}
const script = path.join(dir, 'welcart-cart-handoff.js');
const html = path.join(dir, 'sample-cart.html');
const item = path.join(dir, 'item-design.html');
let js = fs.readFileSync(script, 'utf8').replace(/\r\n/g, '\n');
js = replaceOnce(js, "  const optionName = '名入れのお名前';", `  const optionName = '名入れのお名前';
  const revisionName = '刺繍受付版';
  const originalEvaluate = OrderForm.evaluate;

  function embroideryText(rule, row) {
    const value = row.values?.f0;
    if (typeof value !== 'string') return '';
    if (rule.mode !== 'phrase') return value.replace(/\\r\\n?/g, '\\n');
    return /^\\d+$/.test(value) ? (rule.phrases[Number(value)] ?? '') : '';
  }
  function embroideryFee(rule, text) {
    return Math.max(0, Array.from(text).length - rule.included) * rule.fee;
  }
  OrderForm.evaluate = function (p, row) {
    const details = originalEvaluate(p, row);
    if (!p?.embroidery || details.need.length || details.bad.length) return details;
    const text = embroideryText(p.embroidery, row);
    const fee = embroideryFee(p.embroidery, text) * row.qty;
    if (fee) {
      details.fee += fee;
      details.parts.push('刺繍の追加料金 ' + fee.toLocaleString('ja-JP') + '円');
    }
    return details;
  };

  function managedLine(product, row) {
    const sku = product.skus[row.sku];
    const rule = product.embroidery;
    const text = embroideryText(rule, row);
    const chars = Array.from(text).length;
    const details = OrderForm.evaluate(product, row);
    if (!/^wc[1-9]\\d*$/.test(product.id) || !sku || sku.soldout || sku.code !== row.skuCode ||
        !/^[a-f0-9]{16}$/.test(rule.version) || !Number.isInteger(row.qty) || row.qty < product.minq ||
        !text.trim() || chars > rule.max || (rule.mode === 'letter' && chars !== 1) ||
        (rule.mode === 'phrase' && !rule.phrases.includes(text)) || details.need.length || details.bad.length) {
      throw Error(product.title + 'の刺繍・数量・在庫をご確認ください。');
    }
    return { key: '[' + product.id.slice(2) + '][' + encodeURIComponent(row.skuCode) + ']', quantity: row.qty,
      unitPrice: DemoCart.price(row) + embroideryFee(rule, text), lineExtra: 0, draft: 0,
      personalization: text, revision: rule.version };
  }`);
js = replaceOnce(js, "      if (row.issue) throw Error(product.title + 'の保存時のタイプを確認してください。');",
  "      if (!product || row.issue) throw Error('カートに保存した商品を確認してください。');\n      if (product.embroidery) return managedLine(product, row);");
js = replaceOnce(js, "    return body;\n  }\n\n  async function readCart", `    if (line.revision) body.set('itemOption' + line.key + '[' + encodeURIComponent(revisionName) + ']', line.revision);
    return body;
  }

  function matchesPersonalization(line, text, original) {
    if (!line.revision) return line.personalization === original;
    const prefix = optionName + ' : ';
    const version = revisionName + ' : ' + line.revision;
    const start = text.indexOf(prefix);
    const end = text.lastIndexOf(version);
    if (start < 0 || end < start + prefix.length) return false;
    const value = text.slice(start + prefix.length, end);
    return value === line.personalization || value === line.personalization + '\\n';
  }

  async function readCart`);
js = replaceOnce(js, '        line.personalization === personalization);', '        matchesPersonalization(line, text, personalization));');
const page = replaceOnce(fs.readFileSync(html, 'utf8'),
  '<script src="catalog.js?v=109"></script>',
  '<script src="/?luna_oms_hostinger_catalog=1"></script><script src="catalog.js?v=109"></script>');
const connected = replaceOnce(page,
  '<script src="welcart-cart-handoff.js?v=109.6"></script>',
  '<script src="welcart-cart-handoff.js?v=109.7"></script>');
const product = replaceOnce(fs.readFileSync(item, 'utf8'),
  '<script src="shop-connect.js?v=109&amp;oms=1"></script>',
  '<script src="shop-connect.js?v=109&amp;oms=2"></script>');
fs.writeFileSync(script, js);
fs.writeFileSync(html, connected);
fs.writeFileSync(item, product);
