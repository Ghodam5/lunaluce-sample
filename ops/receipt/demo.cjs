'use strict';
// 架空の注文でサーバーを立てる（このPCからだけ）。out/ に台帳を作る。秘密の値は起動のたびに作る。
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { createReceipts } = require('./service.cjs');
const { makeServer } = require('./server.cjs');
const { createPdf } = require('./pdf.cjs');
const config = require('./config.json');
const orders = require('./sample-orders.json');

(async () => {
  const out = path.join(__dirname, 'out');
  fs.mkdirSync(out, { recursive: true });
  const pdf = await createPdf();
  const receipts = createReceipts({
    file: ':memory:', secret: process.env.RECEIPT_SECRET || randomBytes(32).toString('hex'), config,
    getOrder: async (id) => orders.find((o) => o.id === id), renderPdf: pdf.render,
  });
  const server = makeServer({ receipts, config, apiToken: process.env.RECEIPT_API_TOKEN || randomBytes(32).toString('hex'),
    // スタッフ画面（/staff）は、合言葉を環境変数で渡したときだけ開く。
    staffToken: process.env.RECEIPT_STAFF_TOKEN, findOrderId: async (number) => orders.find((o) => o.number === number)?.id });
  server.listen(8074, '127.0.0.1', async () => {
    for (const order of orders) console.log(order.number, order.paymentMethod, await receipts.link(order.id) || '（対象外）');
  });
})();
