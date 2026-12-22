# 出荷確定（発送ボタン）
B2の送り状を箱に貼る → 箱チェック完了（発送準備完了） → 集荷でヤマトが読み取り、半券を受け取る → 発送ボタン。
`confirm(orderId, { box, checked, by, yamatoReceived: true })` が出荷確定。封入物はここで減り、材料は全部の箱を渡した時に減る（作った時に減らした分は二度減らない）。
発送メールは `list()` を `ordermail/shipments.cjs` の confirmed に渡して作り、`saveDrafts` で便ごとに1通だけ残す。送る機能はない。
まだない：画面のボタン、出荷確定の取り消し。作業画面の「出荷」は `enclosure.applyWorkState` に直接渡さず、この confirm につなぐ。
