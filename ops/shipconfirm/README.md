# 出荷確定（発送ボタン）
B2の送り状を箱に貼る → 箱チェック完了（発送準備完了） → 集荷でヤマトが読み取り、半券を受け取る → 発送ボタン。
`confirm(orderId, { box, checked, by, yamatoReceived: true })` が出荷確定。封入物はここで箱ごとに減る。名入れ材料はここでは減らさず、`../stock` で制作数（`use`）か失敗（`spoil`）を記録した時だけ減る。制作しない完成品・梱包箱は、この箱で出した分をここで減らす。
発送メールは `list()` を `ordermail/shipments.cjs` の confirmed に渡して作り、`saveDrafts` で便ごとに1通だけ残す。送る機能はない。
まだない：画面のボタン、出荷確定の取り消し。作業画面の「出荷」は `enclosure.applyWorkState` に直接渡さず、この confirm につなぐ。
