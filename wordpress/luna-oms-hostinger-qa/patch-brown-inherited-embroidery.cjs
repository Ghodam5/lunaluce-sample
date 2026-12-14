
const fs = require('node:fs');
const path = require('node:path');

const dir = process.argv[2];
if (!dir) throw Error('Usage: node patch-brown-inherited-embroidery.cjs <qa-checkout-directory>');

function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Unexpected source near: ' + before.slice(0, 150));
  return source.replace(before, () => after);
}

const script = path.join(dir, 'welcart-cart-handoff.js');
const html = path.join(dir, 'sample-cart.html');
let js = fs.readFileSync(script, 'utf8').replace(/\r\n/g, '\n');

js = replaceOnce(js, '  function prepare(rows, order) {', String.raw`  function inheritedEmbroideryLine(product, row) {
    const sku = product.skus[row.sku];
    const profile = product.orderFields;
    const details = OrderForm.evaluate(product, {...row, enabled: true});
    if (!/^wc[1-9]\d*$/.test(product.id) || !sku || sku.soldout || sku.code !== row.skuCode ||
        !Number.isInteger(row.qty) || row.qty < profile.minimum ||
        !/^[a-f0-9]{16}$/.test(profile.version) || details.need.length || details.bad.length) {
      throw Error(product.title + 'の数量・タイプ・必須の指定を確認してください。');
    }
    const options = [['注文欄の受付版', profile.version]];
    const answers = new Map(details.summary.map(({label, text}) => [label, text.replace(/\r\n?/g, '\n')]));
    const orderFees = [];
    let unit = 0;
    let lineFee = 0;
    for (const field of profile.fields) {
      const value = answers.get(field.label) || '';
      const active = !field.when || (answers.get(field.when.label) || '').includes(field.when.contains);
      options.push([field.label, value || (active && field.type === 'select' ? '#NONE#' : '')]);
      if (!value) continue;
      const fee = field.choices.find(choice => choice.text === value)?.fee;
      if (fee?.unit) unit += fee.amount;
      else if (fee) orderFees.push([product.id + ':' + field.id, fee.amount]);
      const extra = Array.from(value).length - field.limit;
      if (field.over && extra > 0) {
        const cost = extra * field.over.per;
        if (field.over.unit) unit += cost;
        else lineFee += cost;
        if (field.over.base) orderFees.push([product.id + ':' + field.id, field.over.base]);
      }
    }
    return {key: '[' + product.id.slice(2) + '][' + encodeURIComponent(row.skuCode) + ']',
      quantity: row.qty, unitPrice: DemoCart.price(row) + unit, lineExtra: 0, draft: 0,
      orderOptions: options, orderFieldsLineFee: lineFee, orderFieldsFees: orderFees, personalization: null};
  }

  function formOptionKey(label) {
    return encodeURIComponent(label).replace(/%20/g, '+').replace(/[!'()*~]/g,
      ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
  }

  function matchesOrderOptions(line, row) {
    const normalized = value => decodeURIComponent(value.replace(/\+/g, ' ')).replace(/\r\n?/g, '\n');
    const present = [...row.querySelectorAll('input[name^="itemOption["]')].map(input =>
      [normalized(input.name.slice(input.name.lastIndexOf('[') + 1, -1)), normalized(input.value)]);
    const values = new Map(present);
    return line.orderOptions.every(([label, value]) => (values.get(label) || '') === value);
  }

  function prepare(rows, order) {`);

js = replaceOnce(js,
  '      if (product.embroidery) return managedLine(product, row);',
  '      if (product.orderFields?.embroidery) return inheritedEmbroideryLine(product, row);\n' +
  '      if (product.embroidery) return managedLine(product, row);');
js = replaceOnce(js,
  '    const keys = resultLines.map(line => JSON.stringify([line.key, line.personalization]));',
  '    const keys = resultLines.map(line => JSON.stringify([line.key, line.orderOptions ?? line.personalization]));');
js = replaceOnce(js,
  "    if (line.revision) body.set('itemOption' + line.key + '[' + encodeURIComponent(revisionName) + ']', line.revision);",
  "    if (line.revision) body.set('itemOption' + line.key + '[' + encodeURIComponent(revisionName) + ']', line.revision);\n" +
  "    for (const [label, value] of line.orderOptions || []) {\n" +
  "      body.set('itemOption' + line.key + '[' + formOptionKey(label) + ']', value);\n" +
  '    }');
js = replaceOnce(js,
  '        matchesPersonalization(line, text, personalization));',
  '        (line.orderOptions ? matchesOrderOptions(line, row) : matchesPersonalization(line, text, personalization)));');
js = replaceOnce(js, '    return found;', String.raw`    const orderFieldsFees = new Map();
    let richExtra = 0;
    for (const line of matched) {
      richExtra += line.orderFieldsLineFee || 0;
      for (const [key, fee] of line.orderFieldsFees || []) {
        orderFieldsFees.set(key, Math.max(orderFieldsFees.get(key) || 0, fee));
      }
    }
    richExtra += [...orderFieldsFees.values()].reduce((sum, fee) => sum + fee, 0);
    const observedRich = Number(root.querySelector('[data-luna-order-fields-fee]')?.dataset.lunaOrderFieldsFee ?? 0);
    if (observedRich !== richExtra) throw Error('Welcartの商品別の追加料金が一致しません。');
    return found;`);
const page = replaceOnce(fs.readFileSync(html, 'utf8'),
  '<script src="welcart-cart-handoff.js?v=109.7"></script>',
  '<script src="welcart-cart-handoff.js?v=109.9"></script>');
fs.writeFileSync(script, js);
fs.writeFileSync(html, page);
