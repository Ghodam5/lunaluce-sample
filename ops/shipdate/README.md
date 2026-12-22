# 出荷日の逆算（試作）
式の日・お届け希望日・届け先・商品の制作日数・営業日カレンダーから、作る日と出す日を出す。通信も保存もしない。
```
npm test      # 外部の部品は不要
npm run demo  # 架空の注文5件の「今日作る一覧」
```
## 使い方
`planOrder(order, { config, calendar, now })` / `dailyPlan(orders, 同じ)`。
- order: `{ id, orderedAt, weddingDate?, requestedDate?, prefecture? | address?, needsProof?, confirmedAt?, produced?, cancelled?, override?: { makeDate?, shipDate? }, lines: [{ productCode, category? }] }`
- calendar: OMSのカレンダー設定そのもの（`weekly, on, off, am, long`）か、OMSが書き出す `businessDays`（`from, to, holidays, halfDays`）。休みはOMSで決め、この部品には書かない。
- 注意: OMSの設定は今はブラウザの中（localStorage `luna-oms-builder-draft-v1`）にある。サーバーで動かすには、OMS側でサーバーに保存する必要がある。
- サーバー保存の設定は `loadCalendar(ファイル)`（calendar-store.cjs）で読み、返る `calendar` を渡す。保存する側（OMS本体）はCodexの担当。形は fixtures/calendar.json。
- 返り値の status: `impossible`（今から作っても間に合わない）/ `behind`（遅れているが間に合う）/ `today` / `ok`

## 仮の値（config.json）
締切13:00、午前営業は営業日扱い、式の前日着、希望日と式の前日の早いほう、制作日数（ウェルカムボード・焼き菓子は営業日5日、その他は既定2日。config.json の production で商品・分類ごとに変えられる）、配送日数（既定1日、北海道・九州2日、沖縄3日、不明3日。愛知発の目安で、ヤマトの表とは未照合）。
