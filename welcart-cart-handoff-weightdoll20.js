/* ブラウン版 v109 の Hostinger 検証店専用。Welcart が実カート・価格・注文を管理する。 */
(() => {
  'use strict';

  const cartPage = '/renewal-options-qa/sample-cart.html';
  const cartPath = '/usces-cart/';
  if (location.origin !== 'https://methodic-ivory-capybara-47.hostingersite.com' ||
      location.pathname !== cartPage) return;

  const submit = document.getElementById('welcart-transfer');
  const feedback = document.getElementById('welcart-transfer-status');
  if (!submit || !feedback) return;

  // 表示商品IDとSKUを、検証店のWelcart投稿IDに対応させる。
  const products = new Map([
  [
    "42902:00000AGQD-5",
    {
      "post": 17,
      "sku": "00000AGQD-5",
      "options": [
        "イニシャル",
        "男の子",
        "英字・ひらがな"
      ],
      "personalization": true
    }
  ],
  [
    "42902:ASD5-C",
    {
      "post": 17,
      "sku": "ASD5-C",
      "options": [
        "自由メッセージ",
        "男の子",
        "英字・ひらがな"
      ],
      "personalization": true,
      "freeText": {
        "index": 7,
        "key": "名入れ：メッセージ",
        "part": "area",
        "required": true,
        "included": 20,
        "perCharacter": 0,
        "maxChars": 20,
        "minQty": 1,
        "maxQty": 999,
        "perUnit": true,
        "draft": 0
      }
    }
  ],
  [
    "54932:ag-d24mocamoko-jiyubun",
    {
      "post": 20,
      "sku": "ag-d24mocamoko-jiyubun",
      "options": [],
      "personalization": true,
      "freeText": {
        "index": 6,
        "key": "名入れ：メッセージ",
        "part": "area",
        "required": true,
        "included": 20,
        "perCharacter": 0,
        "maxChars": 20,
        "minQty": 1,
        "maxQty": 999,
        "perUnit": true,
        "draft": 0
      }
    }
  ],
  [
    "48852:pb302oiwaikairo",
    {
      "post": 23,
      "sku": "pb302oiwaikairo",
      "options": [],
      "personalization": true,
      "printedHeading": {
        "index": 2,
        "label": "B/表書き",
        "choices": [
          "御年賀",
          "御祝",
          "内祝",
          "御祝儀",
          "満員御礼",
          "謹賀新年",
          "感謝",
          "御礼",
          "お年玉",
          "ご挨拶",
          "その他"
        ],
        "custom": "その他",
        "customLabel": "表書きの文字",
        "customLimit": 4
      },
      "freeText": {
        "index": 1,
        "key": "名入れ：メッセージ",
        "part": "text",
        "required": false,
        "included": 20,
        "perCharacter": 20,
        "minQty": 10,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "43470:hf61404",
    {
      "post": 7,
      "sku": "hf61404",
      "options": [],
      "personalization": false
    }
  ],
  [
    "47729:pb176namesheet",
    {
      "post": 26,
      "sku": "pb176namesheet",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "2": {
            "k": "同意・確認",
            "part": "agree",
            "role": "",
            "label": "※お名入れは「A~Bが同一データ」かつ「10個以上」にてご注文ください。（9個までは原稿作成料発生）",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "確認しました",
                "fee": null,
                "over": null
              },
              {
                "t": "9個迄原稿作成料1000円発生に同意し注文",
                "fee": {
                  "amt": 1000,
                  "per": "order",
                  "from": false
                },
                "over": null
              }
            ]
          }
        },
        "selections": [
          {
            "index": 0,
            "label": "B．デザイン",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "かき氷"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "アロハ"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "グッドデイ"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "ラッキーセブン"
              }
            ]
          },
          {
            "index": 2,
            "label": "※お名入れは「A~Bが同一データ」かつ「10個以上」にてご注文ください。（9個までは原稿作成料発生）",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認しました"
              },
              {
                "min": 1,
                "max": 9,
                "fee": 1000,
                "text": "9個迄原稿作成料1000円発生に同意し注文"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ],
        "note": "同一デザイン・同一内容で9個以下を注文するときは、原稿作成料1,000円への同意が必要です。"
      },
      "freeText": {
        "index": 1,
        "key": "名入れ：お名前",
        "part": "text",
        "required": false,
        "included": 20,
        "perCharacter": 20,
        "minQty": 1,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "53122:pb177starbox",
    {
      "post": 27,
      "sku": "pb177starbox",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {},
        "selections": [
          {
            "index": 1,
            "label": "14個までのご注文はキャンセルします",
            "options": [
              {
                "min": 15,
                "max": 29,
                "fee": 0,
                "text": "確認した"
              }
            ]
          },
          {
            "index": 2,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 15,
                "max": 29,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ]
      },
      "freeText": {
        "index": 0,
        "key": "名入れ：日付・記念日",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 15,
        "maxQty": 29,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "53122:pb177starbox30",
    {
      "post": 27,
      "sku": "pb177starbox30",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {},
        "selections": [
          {
            "index": 1,
            "label": "14個までのご注文はキャンセルします",
            "options": [
              {
                "min": 30,
                "max": 999,
                "fee": 0,
                "text": "確認した"
              }
            ]
          },
          {
            "index": 2,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 30,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ]
      },
      "freeText": {
        "index": 0,
        "key": "名入れ：日付・記念日",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 30,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "69301:pb275taikobox",
    {
      "post": 28,
      "sku": "pb275taikobox",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "0": {
            "k": "同意・確認",
            "part": "agree",
            "role": "",
            "label": "ご注文数は",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "12個以上です",
                "fee": null,
                "over": null
              }
            ]
          },
          "1": {
            "k": "同意・確認",
            "part": "agree",
            "role": "",
            "label": "お名入れに細かな指示（改行位置、文字数超過など）がある場合は有料対応(500円〜内容により変動)となります。",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "確認した！おまかせでOK",
                "fee": null,
                "over": null
              }
            ]
          }
        },
        "selections": [
          {
            "index": 0,
            "label": "ご注文数は",
            "options": [
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "12個以上です"
              }
            ]
          },
          {
            "index": 1,
            "label": "お名入れに細かな指示（改行位置、文字数超過など）がある場合は有料対応(500円〜内容により変動)となります。",
            "options": [
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "確認した！おまかせでOK"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ],
        "note": "11個以下と個別の印字指示は別途お見積りのため、検証カートは12個以上・通常の印字に対応しています。"
      },
      "freeText": {
        "index": 2,
        "key": "名入れ：お名前",
        "part": "text",
        "required": false,
        "included": 20,
        "perCharacter": 20,
        "minQty": 12,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "69406:pb278welovepiano",
    {
      "post": 29,
      "sku": "pb278welovepiano",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "3": {
            "k": "同意・確認",
            "part": "agree",
            "role": "",
            "label": "お名入れに細かな指示（改行位置、文字数超過など）がある場合は有料対応(500円〜内容により変動)となります。",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "確認した！おまかせでOK",
                "fee": null,
                "over": null
              }
            ]
          }
        },
        "selections": [
          {
            "index": 1,
            "label": "25個からご注文受付（24個までは自動キャンセル）",
            "options": [
              {
                "min": 25,
                "max": 999,
                "fee": 0,
                "text": "確認した"
              }
            ]
          },
          {
            "index": 2,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 25,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れに細かな指示（改行位置、文字数超過など）がある場合は有料対応(500円〜内容により変動)となります。",
            "options": [
              {
                "min": 25,
                "max": 999,
                "fee": 0,
                "text": "確認した！おまかせでOK"
              }
            ]
          }
        ],
        "note": "個別の印字指示は別途お見積りです。"
      },
      "freeText": {
        "index": 0,
        "key": "名入れ：日付・記念日",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 25,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "69417:pb242pianobox",
    {
      "post": 30,
      "sku": "pb242pianobox",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "3": {
            "k": "同意・確認",
            "part": "agree",
            "role": "",
            "label": "お名入れに細かな指示（改行位置、文字数超過など）がある場合は有料対応(500円〜内容により変動)となります。",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "確認した！おまかせでOK",
                "fee": null,
                "over": null
              }
            ]
          }
        },
        "selections": [
          {
            "index": 1,
            "label": "9個までのご注文はキャンセルします",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した"
              }
            ]
          },
          {
            "index": 2,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れに細かな指示（改行位置、文字数超過など）がある場合は有料対応(500円〜内容により変動)となります。",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した！おまかせでOK"
              }
            ]
          }
        ],
        "note": "個別の印字指示は別途お見積りです。"
      },
      "freeText": {
        "index": 0,
        "key": "名入れ：お名前",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 10,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "70302:pb290disfmamori-cookies",
    {
      "post": 31,
      "sku": "pb290disfmamori-cookies",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "2": {
            "k": "お知らせ（長文の項目名）",
            "part": "choice",
            "role": "",
            "label": "Aお菓子+B+C同一内容で10個以上でご注文ください。(9個までは原稿作成料1000円必要)",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "※確認した",
                "fee": null
              },
              {
                "t": "9個迄原稿作成手数料+1000円に同意して注文",
                "fee": {
                  "amt": 1000,
                  "per": "order",
                  "from": false
                }
              }
            ]
          }
        },
        "selections": [
          {
            "index": 0,
            "label": "B.四字熟語",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "合格祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "必勝祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "優勝祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "絶対全国"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "全国制覇"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "天下無双"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "一球入魂"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "大安吉日"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "福徳円満"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "感謝感激"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "交通安全"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "謹賀新年"
              }
            ]
          },
          {
            "index": 2,
            "label": "Aお菓子+B+C同一内容で10個以上でご注文ください。(9個までは原稿作成料1000円必要)",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "※確認した"
              },
              {
                "min": 1,
                "max": 9,
                "fee": 1000,
                "text": "9個迄原稿作成手数料+1000円に同意して注文"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ],
        "note": "同じお菓子・四字熟語・印字内容で9個以下を注文するときは、原稿作成料1,000円への同意が必要です。"
      },
      "freeText": {
        "index": 1,
        "key": "名入れ：お名前",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 1,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "70302:pb290disfmamori-ame3",
    {
      "post": 31,
      "sku": "pb290disfmamori-ame3",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "2": {
            "k": "お知らせ（長文の項目名）",
            "part": "choice",
            "role": "",
            "label": "Aお菓子+B+C同一内容で10個以上でご注文ください。(9個までは原稿作成料1000円必要)",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "※確認した",
                "fee": null
              },
              {
                "t": "9個迄原稿作成手数料+1000円に同意して注文",
                "fee": {
                  "amt": 1000,
                  "per": "order",
                  "from": false
                }
              }
            ]
          }
        },
        "selections": [
          {
            "index": 0,
            "label": "B.四字熟語",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "合格祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "必勝祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "優勝祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "絶対全国"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "全国制覇"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "天下無双"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "一球入魂"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "大安吉日"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "福徳円満"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "感謝感激"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "交通安全"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "謹賀新年"
              }
            ]
          },
          {
            "index": 2,
            "label": "Aお菓子+B+C同一内容で10個以上でご注文ください。(9個までは原稿作成料1000円必要)",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "※確認した"
              },
              {
                "min": 1,
                "max": 9,
                "fee": 1000,
                "text": "9個迄原稿作成手数料+1000円に同意して注文"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ],
        "note": "同じお菓子・四字熟語・印字内容で9個以下を注文するときは、原稿作成料1,000円への同意が必要です。"
      },
      "freeText": {
        "index": 1,
        "key": "名入れ：お名前",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 1,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "70302:pb290disfmamori-jelly1ame1",
    {
      "post": 31,
      "sku": "pb290disfmamori-jelly1ame1",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "2": {
            "k": "お知らせ（長文の項目名）",
            "part": "choice",
            "role": "",
            "label": "Aお菓子+B+C同一内容で10個以上でご注文ください。(9個までは原稿作成料1000円必要)",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "※確認した",
                "fee": null
              },
              {
                "t": "9個迄原稿作成手数料+1000円に同意して注文",
                "fee": {
                  "amt": 1000,
                  "per": "order",
                  "from": false
                }
              }
            ]
          }
        },
        "selections": [
          {
            "index": 0,
            "label": "B.四字熟語",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "合格祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "必勝祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "優勝祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "絶対全国"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "全国制覇"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "天下無双"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "一球入魂"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "大安吉日"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "福徳円満"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "感謝感激"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "交通安全"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "謹賀新年"
              }
            ]
          },
          {
            "index": 2,
            "label": "Aお菓子+B+C同一内容で10個以上でご注文ください。(9個までは原稿作成料1000円必要)",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "※確認した"
              },
              {
                "min": 1,
                "max": 9,
                "fee": 1000,
                "text": "9個迄原稿作成手数料+1000円に同意して注文"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ],
        "note": "同じお菓子・四字熟語・印字内容で9個以下を注文するときは、原稿作成料1,000円への同意が必要です。"
      },
      "freeText": {
        "index": 1,
        "key": "名入れ：お名前",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 1,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "70302:pb290disfmamori-konpei",
    {
      "post": 31,
      "sku": "pb290disfmamori-konpei",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "2": {
            "k": "お知らせ（長文の項目名）",
            "part": "choice",
            "role": "",
            "label": "Aお菓子+B+C同一内容で10個以上でご注文ください。(9個までは原稿作成料1000円必要)",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "※確認した",
                "fee": null
              },
              {
                "t": "9個迄原稿作成手数料+1000円に同意して注文",
                "fee": {
                  "amt": 1000,
                  "per": "order",
                  "from": false
                }
              }
            ]
          }
        },
        "selections": [
          {
            "index": 0,
            "label": "B.四字熟語",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "合格祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "必勝祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "優勝祈願"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "絶対全国"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "全国制覇"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "天下無双"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "一球入魂"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "大安吉日"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "福徳円満"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "感謝感激"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "交通安全"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "謹賀新年"
              }
            ]
          },
          {
            "index": 2,
            "label": "Aお菓子+B+C同一内容で10個以上でご注文ください。(9個までは原稿作成料1000円必要)",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "※確認した"
              },
              {
                "min": 1,
                "max": 9,
                "fee": 1000,
                "text": "9個迄原稿作成手数料+1000円に同意して注文"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ],
        "note": "同じお菓子・四字熟語・印字内容で9個以下を注文するときは、原稿作成料1,000円への同意が必要です。"
      },
      "freeText": {
        "index": 1,
        "key": "名入れ：お名前",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 1,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "70386:pb289smilebox",
    {
      "post": 32,
      "sku": "pb289smilebox",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "2": {
            "k": "同意・確認",
            "part": "agree",
            "role": "",
            "label": "カラー",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "ピンク",
                "fee": null,
                "over": null
              },
              {
                "t": "ブルー",
                "fee": null,
                "over": null
              },
              {
                "t": "イエロー",
                "fee": null,
                "over": null
              }
            ]
          }
        },
        "selections": [
          {
            "index": 1,
            "label": "１色10個よりご注文受付。※9個まで、色MIX合計10個は自動キャンセル",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した"
              }
            ]
          },
          {
            "index": 2,
            "label": "カラー",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "ピンク"
              },
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "ブルー"
              },
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "イエロー"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ],
        "note": "色を混ぜず、1色・同一内容で10個以上を指定してください。"
      },
      "freeText": {
        "index": 0,
        "key": "名入れ：日付・記念日",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 10,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "70670:pb251namedarumab",
    {
      "post": 33,
      "sku": "pb251namedarumab",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {},
        "selections": [
          {
            "index": 1,
            "label": "12個よりご注文受付（※11個までは自動キャンセル",
            "options": [
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "確認した"
              }
            ]
          },
          {
            "index": 2,
            "label": "願掛け文字×お色",
            "options": [
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "合格×ホワイト"
              },
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "合格×ピンク"
              },
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "合格×アソート (約半々）"
              },
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "必勝×ホワイト"
              },
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "必勝×ピンク"
              },
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "必勝×アソート (約半々）"
              },
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "感謝×ホワイト"
              },
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "感謝×ピンク"
              },
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "感謝×アソート (約半々）"
              },
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "入魂×ホワイト"
              },
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "入魂×ピンク"
              },
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "入魂×アソート (約半々）"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 12,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ],
        "note": "同じ色・同じ注文内容で12個以上を指定してください。"
      },
      "freeText": {
        "index": 0,
        "key": "名入れ：日付・記念日",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 12,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "71342:pb283ranbowbox",
    {
      "post": 34,
      "sku": "pb283ranbowbox",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {},
        "selections": [
          {
            "index": 0,
            "label": "レインボーのお色",
            "options": [
              {
                "min": 6,
                "max": 999,
                "fee": 0,
                "text": "定番7色レインボー"
              },
              {
                "min": 6,
                "max": 999,
                "fee": 0,
                "text": "5色レインボー(赤黄緑青紫)"
              }
            ]
          },
          {
            "index": 2,
            "label": "同一内容で6個よりご注文受付※5個までは自動キャンセル",
            "options": [
              {
                "min": 6,
                "max": 999,
                "fee": 0,
                "text": "確認した"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 6,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ]
      },
      "freeText": {
        "index": 1,
        "key": "名入れ：日付・記念日",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 6,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "71369:fla111ari",
    {
      "post": 35,
      "sku": "fla111ari",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "0": {
            "k": "配送・お届け日",
            "part": "choice",
            "role": "",
            "label": "FLAVORの配送先",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "通常地域（FLAVORのみ送料無料）",
                "fee": null
              },
              {
                "t": "北海道・沖縄・離島（送料1,300円に同意）",
                "fee": null
              }
            ]
          },
          "1": {
            "k": "お急ぎ・納期",
            "part": "choice",
            "role": "",
            "label": "FLAVORのお届け方法",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "通常出荷（約7営業日後）",
                "fee": null
              },
              {
                "t": "配送日を指定（注文の10日後から）",
                "fee": null
              }
            ]
          }
        },
        "selections": [
          {
            "index": 0,
            "label": "FLAVORの配送先",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "通常地域（FLAVORのみ送料無料）"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "北海道・沖縄・離島（送料1,300円に同意）"
              }
            ]
          },
          {
            "index": 1,
            "label": "FLAVORのお届け方法",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "通常出荷（約7営業日後）"
              },
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "配送日を指定（注文の10日後から）"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 1,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          }
        ],
        "note": "FLAVORのみのご注文は通常地域が送料無料、北海道・沖縄・離島は送料1,300円です。到着希望日・時間帯はWelcartで入力してください。希望日は注文の10日後から選べます。",
        "shipping": {
          "regionIndex": 0,
          "modeIndex": 1
        }
      },
      "freeText": {
        "index": 2,
        "key": "名入れ：日付・記念日",
        "part": "text",
        "required": false,
        "included": 20,
        "perCharacter": 20,
        "minQty": 1,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "71499:pb310nairehina",
    {
      "post": 36,
      "sku": "pb310nairehina",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "3": {
            "k": "配送・お届け日",
            "part": "choice",
            "role": "",
            "label": "10個よりご注文受付商品です※9個迄は原稿作成手数料￥1000必要",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "10個以上で注文",
                "fee": null
              }
            ]
          }
        },
        "selections": [
          {
            "index": 0,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          },
          {
            "index": 2,
            "label": "9個までのご注文はキャンセルします",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した"
              }
            ]
          },
          {
            "index": 3,
            "label": "10個よりご注文受付商品です※9個迄は原稿作成手数料￥1000必要",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "10個以上で注文"
              }
            ]
          }
        ],
        "note": "本店の「9個までキャンセル」の確認欄に合わせ、検証カートは10個以上で受け付けます。"
      },
      "freeText": {
        "index": 1,
        "key": "名入れ：お名前",
        "part": "text",
        "required": false,
        "included": 20,
        "perCharacter": 20,
        "minQty": 10,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "72352:pb318violinbox",
    {
      "post": 37,
      "sku": "pb318violinbox",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "3": {
            "k": "同意・確認",
            "part": "agree",
            "role": "",
            "label": "お名入れに細かな指示（改行位置、文字数超過など）がある場合は有料対応(500円〜内容により変動)となります。",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "確認した！おまかせでOK",
                "fee": null,
                "over": null
              }
            ]
          }
        },
        "selections": [
          {
            "index": 1,
            "label": "9個までのご注文はキャンセルします",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した"
              }
            ]
          },
          {
            "index": 2,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れに細かな指示（改行位置、文字数超過など）がある場合は有料対応(500円〜内容により変動)となります。",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した！おまかせでOK"
              }
            ]
          }
        ],
        "note": "個別の印字指示は別途お見積りです。"
      },
      "freeText": {
        "index": 0,
        "key": "名入れ：お名前",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 10,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ],
  [
    "72358:pb313rhythmbox",
    {
      "post": 38,
      "sku": "pb313rhythmbox",
      "options": [],
      "personalization": true,
      "catalog": {
        "overrides": {
          "3": {
            "k": "同意・確認",
            "part": "agree",
            "role": "",
            "label": "お名入れに細かな指示（改行位置、文字数超過など）がある場合は有料対応(500円〜内容により変動)となります。",
            "req": true,
            "form": "選択（1つ）",
            "lim": null,
            "ph": "",
            "opts": [
              {
                "t": "確認した！おまかせでOK",
                "fee": null,
                "over": null
              }
            ]
          }
        },
        "selections": [
          {
            "index": 1,
            "label": "9個までのご注文はキャンセルします",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した"
              }
            ]
          },
          {
            "index": 2,
            "label": "お名入れ入力欄はお客様にて文字数カウントが必要です。",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した/文字数超過の場合原稿作成手数料￥500+1文字ごとに20円追加に同意"
              }
            ]
          },
          {
            "index": 3,
            "label": "お名入れに細かな指示（改行位置、文字数超過など）がある場合は有料対応(500円〜内容により変動)となります。",
            "options": [
              {
                "min": 10,
                "max": 999,
                "fee": 0,
                "text": "確認した！おまかせでOK"
              }
            ]
          }
        ],
        "note": "個別の印字指示は別途お見積りです。"
      },
      "freeText": {
        "index": 0,
        "key": "名入れ：お名前",
        "part": "text",
        "required": true,
        "included": 20,
        "perCharacter": 20,
        "minQty": 10,
        "maxQty": 999,
        "perUnit": false,
        "draft": 500
      }
    }
  ]
]);
  const optionName = '名入れのお名前';
  const revisionName = '刺繍受付版';
  const originalEvaluate = OrderForm.evaluate;

  function embroideryText(rule, row) {
    const value = row.values?.f0;
    if (typeof value !== 'string') return '';
    if (rule.mode !== 'phrase') return value.replace(/\r\n?/g, '\n');
    return /^\d+$/.test(value) ? (rule.phrases[Number(value)] ?? '') : '';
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
    if (!/^wc[1-9]\d*$/.test(product.id) || !sku || sku.soldout || sku.code !== row.skuCode ||
        !/^[a-f0-9]{16}$/.test(rule.version) || !Number.isInteger(row.qty) || row.qty < product.minq ||
        !text.trim() || chars > rule.max || (rule.mode === 'letter' && chars !== 1) ||
        (rule.mode === 'phrase' && !rule.phrases.includes(text)) || details.need.length || details.bad.length) {
      throw Error(product.title + 'の刺繍・数量・在庫をご確認ください。');
    }
    return { key: '[' + product.id.slice(2) + '][' + encodeURIComponent(row.skuCode) + ']', quantity: row.qty,
      unitPrice: DemoCart.price(row) + embroideryFee(rule, text), lineExtra: 0, draft: 0,
      personalization: text, revision: rule.version };
  }
  const brownCartKey = 'lunaluce-qa-v109-demo-cart-v1';
  const brownOrderKey = 'lunaluce-qa-v109-demo-order-v2';

  const originalForRow = ProductOptions.forRow;
  ProductOptions.forRow = function (product, row) {
    const result = originalForRow(product, row);
    const registered = products.get(row?.id + ':' + row?.skuCode);
    if (registered?.catalog) {
      const {overrides, note} = registered.catalog;
      const {minQty, maxQty} = registered.freeText;
      const fields = result.spec.fields.map((field, index) => overrides[index] ?? field);
      const limits = maxQty === 999 ? minQty + '個以上' : minQty + '〜' + maxQty + '個';
      const notes = [...(result.spec.notes ?? []), 'このSKUの注文数量は' + limits + 'です。'];
      if (note) notes.push(note);
      return {...result, minq: minQty, minnote: '', spec: {...result.spec, fields, notes, requireInput: true}};
    }
    const heading = registered?.printedHeading;
    if (!heading) return result;

    // 表書きは贈答用の包装設定ではなく、この商品の印字内容に含める。
    const {index, label, choices, custom, customLabel, customLimit} = heading;
    const fields = result.spec.fields.slice();
    fields[index] = {...fields[index], part: 'choice', label, req: true, opts: choices.map(t => ({t}))};
    const customSelected = {f: index, has: custom};
    fields.push({part: 'text', label: customLabel, lim: customLimit,
      showIf: customSelected, requireIf: customSelected});
    return {...result, spec: {...result.spec, fields, requireInput: true}};
  };

  function inheritedEmbroideryLine(product, row) {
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

  function prepare(rows, order) {
    if (!rows.length) throw Error('カートに商品を追加してください。');
    if (order.campaign || order.options?.wraps?.some(wrap => wrap.mode !== 'none') ||
        ['bag', 'seal', 'paper'].some(type => order.options?.[type]?.on) ||
        order.memo?.trim()) {
      throw Error('この検証環境の連携は商品と商品別の刺繍に対応しています。包装・キャンペーンの選択と備考は確認して外してください。');
    }

    const resultLines = rows.map(row => {
      const master = products.get(row.id + ':' + row.skuCode);
      const product = ShopCatalog.get(row.id);
      if (!product || row.issue) throw Error('カートに保存した商品を確認してください。');
      if (product.orderFields?.embroidery) return inheritedEmbroideryLine(product, row);
      if (product.embroidery) return managedLine(product, row);
      if (!master || JSON.stringify(row.opts.map(option => option.value)) !== JSON.stringify(master.options)) {
        throw Error(product.title + 'のこのSKU・選択は検証店に未登録です。');
      }

      const formProduct = ProductOptions.forRow(product, row);
      const details = OrderForm.evaluate(formProduct, row);
      if (details.need.length || details.bad.length ||
          ((row.enabled || OrderForm.requiresInput(formProduct)) && row.qty < formProduct.minq)) {
        throw Error(product.title + 'の数量と必須の指定を確認してください。');
      }
      const policy = master.freeText;
      const textField = policy ? formProduct.spec?.fields[policy.index] : null;
      const freeText = policy ? (row.values['f' + policy.index] ?? '') : '';
      if (policy && (textField?.k !== policy.key || textField.part !== policy.part ||
          typeof freeText !== 'string' || (policy.required && !freeText.trim()) ||
          (policy.maxChars && Array.from(freeText).length > policy.maxChars) ||
          row.qty < policy.minQty || row.qty > policy.maxQty)) {
        throw Error(product.title + 'の自由文の指定を確認してください。');
      }
      let selectionFee = 0;
      for (const selection of master.catalog?.selections ?? []) {
        const value = row.values['f' + selection.index];
        const option = /^\d+$/.test(value ?? '') ? selection.options[Number(value)] : null;
        if (!option || row.qty < option.min || row.qty > option.max) {
          throw Error(product.title + 'の「' + selection.label + '」を注文数量に合わせて選び直してください。');
        }
        selectionFee += option.fee;
      }
      const freeTextExtra = policy && freeText.trim()
        ? Math.max(0, Array.from(freeText).length - policy.included) * policy.perCharacter
        : 0;
      const unitExtra = policy?.perUnit ? freeTextExtra : 0;
      const lineExtra = policy?.perUnit ? 0 : freeTextExtra + selectionFee;
      const draft = !policy?.perUnit && freeTextExtra ? policy.draft : 0;
      if (details.fee !== unitExtra * row.qty + lineExtra || details.draft !== draft) {
        throw Error(product.title + 'の追加料金に対応するWelcart設定が未登録です。');
      }

      const entries = row.opts.map(option => ({label: option.name, text: option.value}))
        .concat(details.summary.filter(entry => !textField || entry.label !== textField.label));
      // Welcartの料金計算は末尾の自由文を使う。改行や空白は入力されたまま渡す。
      if (textField) entries.push({label: '自由文', text: freeText});
      const personalization = master.personalization
        ? entries.map(entry => entry.label + '：' + entry.text).join('\n')
        : null;
      if ((!master.personalization && entries.length) ||
          (personalization !== null && Array.from(personalization).length > 4096)) {
        throw Error(product.title + 'の指定内容を検証店で受け取れません。');
      }

      return {
        key: '[' + master.post + '][' + encodeURIComponent(row.skuCode) + ']',
        quantity: row.qty,
        unitPrice: DemoCart.price(row) + unitExtra,
        lineExtra,
        draft,
        shippingChoice: master.catalog?.shipping ?
          [row.values['f' + master.catalog.shipping.regionIndex], row.values['f' + master.catalog.shipping.modeIndex]].join('/') : null,
        personalization
      };
    });

    const keys = resultLines.map(line => JSON.stringify([line.key, line.orderOptions ?? line.personalization]));
    if (new Set(keys).size !== keys.length) {
      throw Error('同じSKUで刺繍内容も同じ明細は、カートで数量をまとめてください。');
    }
    const shippingChoices = new Set(resultLines.map(line => line.shippingChoice).filter(Boolean));
    if (shippingChoices.size > 1) {
      throw Error('同じ注文内のFLAVORは、お届け先の区分と配送日の指定有無をそろえてください。');
    }
    return resultLines;
  }

  function encodeLine(line) {
    const body = new URLSearchParams({
      ['quant' + line.key]: String(line.quantity),
      ['inCart' + line.key]: 'カートへ入れる',
      usces_referer: location.origin + cartPage
    });
    if (line.personalization !== null) {
      body.set('itemOption' + line.key + '[' + encodeURIComponent(optionName) + ']', line.personalization);
    }
    if (line.revision) body.set('itemOption' + line.key + '[' + encodeURIComponent(revisionName) + ']', line.revision);
    for (const [label, value] of line.orderOptions || []) {
      body.set('itemOption' + line.key + '[' + formOptionKey(label) + ']', value);
    }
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
    return value === line.personalization || value === line.personalization + '\n';
  }

  async function readCart(expected, body) {
    const request = {cache: 'no-store', mode: 'same-origin'};
    if (body) Object.assign(request, {method: 'POST', body});
    const response = await fetch(cartPath, request);
    if (!response.ok || new URL(response.url).pathname !== cartPath) {
      throw Error('Welcartのカートを開けませんでした。');
    }
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const root = doc.getElementById('inside-cart');
    if (!root) throw Error('Welcartのカート画面を確認できませんでした。');
    const fields = [...root.querySelectorAll('#cart_table input[name^="quant["]')];
    if (!fields.length && !root.textContent.includes('カートに商品はございません')) {
      throw Error('Welcartの現在の明細を確認できませんでした。');
    }
    const found = new Set();
    for (const field of fields) {
      const row = field.closest('tr');
      const optionDisplay = row.querySelector('.productname');
      const unitPrice = Number(row.querySelector('.unitprice')?.textContent.trim().replace(/^[￥¥]|[,円\s]/g, '') || NaN);
      const optionPrefix = optionName + ' : ';
      // Welcartの改行用の br は textContent に含まれず、テキストの改行は保持される。
      const text = optionDisplay?.textContent ?? '';
      const optionStart = text.indexOf(optionPrefix);
      const personalization = optionStart < 0
        ? null
        : text.slice(optionStart + optionPrefix.length).replace(/\n$/, '');
      const index = expected.findIndex(line => field.name.endsWith(line.key) &&
        Number(field.value) === line.quantity && line.unitPrice === unitPrice &&
        (line.orderOptions ? matchesOrderOptions(line, row) : matchesPersonalization(line, text, personalization)));
      if (!optionDisplay || index < 0 || found.has(index)) {
        throw Error('Welcart側に別の明細があるか、SKU・価格・数量・刺繍が一致しません。');
      }
      found.add(index);
    }
    const matched = [...found].map(index => expected[index]);
    const orderExtra = matched.reduce((total, line) => total + line.lineExtra, 0) +
      Math.max(0, ...matched.map(line => line.draft));
    const observedExtra = Number(root.querySelector('[data-luna-free-text-order-fee]')?.dataset.lunaFreeTextOrderFee ?? 0);
    if (observedExtra !== orderExtra) throw Error('Welcartの原稿作成・文字超過料金が一致しません。');
    const orderFieldsFees = new Map();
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
    return found;
  }

  async function transfer() {
    const savedCart = localStorage.getItem(brownCartKey);
    const savedOrder = localStorage.getItem(brownOrderKey);
    // 実カートに変更を加える前に、全明細と注文全体の条件を確認する。
    const expected = prepare(DemoCart.read(), DemoCart.readOrder());
    feedback.textContent = 'Welcartのカートと明細を照合しています。';
    let received = await readCart(expected);
    for (const [index, line] of expected.entries()) {
      if (received.has(index)) continue;
      received = await readCart(expected, encodeLine(line));
      if (!received.has(index)) throw Error('Welcartが追加した明細を確認できませんでした。');
    }
    if (received.size !== expected.length) throw Error('Welcartと明細数が一致しません。');

    // 失敗時は元の明細を残す。別タブで更新されたカートを消さない。
    if (localStorage.getItem(brownCartKey) === savedCart &&
        localStorage.getItem(brownOrderKey) === savedOrder) {
      localStorage.removeItem(brownCartKey);
      localStorage.removeItem(brownOrderKey);
    }
    location.assign(cartPath);
  }

  submit.hidden = false;
  document.getElementById('check-order').hidden = true;
  submit.disabled = false;
  submit.addEventListener('click', async () => {
    submit.disabled = true;
    try {
      if (navigator.locks) {
        await navigator.locks.request('lunaluce-qa-welcart-cart', transfer);
      } else {
        await transfer();
      }
    } catch (error) {
      feedback.textContent = '注文手続きに進めませんでした。' + error.message + ' ';
      const link = document.createElement('a');
      link.href = cartPath;
      link.textContent = 'Welcartのカートを確認';
      feedback.append(link);
      submit.disabled = false;
    }
  });
})();
