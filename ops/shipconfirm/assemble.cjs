'use strict';
// 封入物・在庫・出荷確定を1か所で作る。別々のプロセスで作ると、確定した箱の取り消しを承認できない。
// 発送の画面と、取り消しを承認する封入物の画面（../enclosure/server.cjs）には、ここで作った同じ物を渡す。
const path = require('node:path');
const { createShipConfirm } = require('./confirm.cjs');
const { createEnclosures } = require('../enclosure/enclosure.cjs');
const { createStock } = require('../stock/stock.cjs');

function assemble({ dir, canShip, slipNumbers, now }) {
  const enclosures = createEnclosures({ file: path.join(dir, 'enclosure.db'), config: require('../enclosure/config.json'), now });
  const stock = createStock({ file: path.join(dir, 'stock.db'), config: require('../stock/config.json'), now });
  const ship = createShipConfirm({ file: path.join(dir, 'confirm.db'), enclosures, stock, canShip, slipNumbers, now });
  return { enclosures, stock, ship, close: () => { ship.close(); stock.close(); enclosures.close(); } };
}

module.exports = { assemble };
