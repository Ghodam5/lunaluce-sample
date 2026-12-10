// Luna Luce OMS 部品JS: 42-builder-topdesign（新トップの一番上）
// 新OMS v2（2026-12-10）で追加。茶色の新トップ案（サイトの top-design.html）の一番上の写真と文言、はじめに出す型（モザイク／アーチ）、
// 見比べボタン（Tweaks）を出すか、全ページ上の「説明と見比べ」リンクを出すか（2026-12-10 v94）、トップの情報量（今のまま／すっきり案）を、JSONを触らずに決める。
// 書き出しの topDesign → サイトの tools/apply-oms-export.cjs が site-src/top-design.json に入れる（サイト v93〜）。
// 写真は「商品ID」で選ぶ（サイトはその商品のいまの写真を使う。Welcartにつながっていればその写真）。商品が出せないときのために「代わりの画像」も選べる。
// 元の形はサイトの site-src/top-design.json（builder-data の topDesign）。無いときは下の標準を使う。直していなければ書き出しに入れない。
    const TD_SECTIONS = [['trust', '4つの約束'], ['find', '3つの方法で、さがす'], ['words', 'よく検索されるワード'], ['special', 'いま、おすすめの特集'], ['marquee', '流れる「ありがとう」の文字'], ['day', '結婚式の一日から、さがす'], ['other', '結婚式のほかにも'], ['rank', 'Ranking（売れ筋）'], ['rows', 'カテゴリから、えらぶ（商品の段）'], ['studio', 'Our Studio（工房）'], ['guides', 'ご利用ガイド・ご相談'], ['news', 'お知らせ・営業カレンダー']];
    // 2026-12-10（サイト v95）: 茶色のページのヘッダーのキャンペーンの入口の言葉（緑のページは変わらない）
    // 書いていない古い下書きは、サイトも同じ「開催中のキャンペーン」を使うので画面にもそれを出す。空にしたら空のまま見せてエラーにする
    const TD_CAMPAIGN_LABEL = '開催中のキャンペーン';
    const TD_DEFAULT = {
      hero: {
        type: 'mosaic', visitorSwitch: true, sampleGuide: true, campaignLabel: TD_CAMPAIGN_LABEL,
        mosaic: { label: 'ゲストの数だけ、名前入りのありがとうを。', kicker: '10個からお名入れOK', title: 'ゲストの数だけ、\n名前入りの\nありがとうを。', button: { text: 'ギフトをさがす', href: '#td-find' },
          photos: [{ image: 'images/main-flavor.jpg' }, { product: '48734', image: 'images/kashi-xmas.jpg' }, { product: '270', image: 'images/2024agq-d5.jpg' }, { product: '43515', image: 'images/hf61801.jpg' }, { product: '263', image: 'images/wb-c165n_c165b.jpg' }, { product: '66771', image: 'images/1819.jpg' }, { product: '47484', image: 'images/ecoflavor-104-101.jpg' }, { product: '43524', image: 'images/hf61802.jpg' }, { image: 'images/pb-awairotea.jpg' }] },
        arch: { label: 'ゲストの数だけ、名前入りのありがとうを。', foryou: 'for you', lines: ['ゲストの数だけ、', '名前入りのありがとうを。'], en: 'Name printing in Ichinomiya', lead: '結婚式・発表会・部活の記念品に。\n10個から、カートでお名前を入れるだけ。', photo: { image: 'images/main-flavor.jpg', alt: '名入れの水引を掛けたFLAVOR シフォンケーキ' }, button: { text: 'ギフトをさがす', href: '#td-find' } }
      },
      layout: { mode: 'full', simple: { hide: ['trust', 'words', 'marquee', 'other'], rowsMax: 4 } }
    };
    function builderTdBase() { const b = state.builder; return b.topDesignBase && b.topDesignBase.hero ? b.topDesignBase : TD_DEFAULT; }
    // 直したもの（無ければ元の形）
    function builderTd() { const b = state.builder; return b.topDesign && b.topDesign.hero ? b.topDesign : builderTdBase(); }
    function builderTdOwn() { const b = state.builder; if (!b.topDesign || !b.topDesign.hero) b.topDesign = cloneData({ hero: builderTdBase().hero, layout: builderTdBase().layout }); return b.topDesign; }
    function builderTdChanged() { return !!(state.builder.topDesign && state.builder.topDesign.hero && JSON.stringify(state.builder.topDesign) !== JSON.stringify({ hero: builderTdBase().hero, layout: builderTdBase().layout })); }
    function builderTdProduct(id) { return id ? (state.builder.products || []).find(function (p) { return String(p.id) === String(id); }) || null : null; }
    // 写真1枚 → OMSの画面に出す画像（商品の写真があればそれ、無ければ代わりの画像）
    function builderTdPhotoSrc(ph) { const p = builderTdProduct(ph && ph.product); return p && p.image ? p.image : ph && ph.image || ''; }
    function builderTdLen(v, max) { return typeof v === 'string' && v.trim() && v.length <= max && !/[<>]/.test(v); }
    function builderTopDesignErrors() {
      if (!builderTdChanged()) return [];
      const d = builderTd(), h = d.hero, m = h.mosaic, a = h.arch, out = [];
      const need = function (ok, msg) { if (!ok) out.push('新トップの一番上: ' + msg); };
      need(h.campaignLabel === undefined || builderTdLen(h.campaignLabel, 20) && !/["&]/.test(h.campaignLabel), 'ヘッダーのキャンペーンの入口の言葉は1〜20文字（" & は使えません）');
      need(builderTdLen(m.kicker, 20), 'モザイク型の小見出しは1〜20文字');
      need(builderTdLen(m.title, 40), 'モザイク型の見出しは1〜40文字');
      need(builderTdLen(m.button.text, 16), 'モザイク型のボタンの文字は1〜16文字');
      need(builderTdLen(a.en, 40), 'アーチ型の英字は1〜40文字');
      need(builderTdLen(a.lead, 80), 'アーチ型の説明は1〜80文字');
      need(builderTdLen(a.button.text, 16), 'アーチ型のボタンの文字は1〜16文字');
      need(Array.isArray(a.lines) && a.lines.length >= 1 && a.lines.length <= 3 && a.lines.every(function (l) { return builderTdLen(l, 16); }), 'アーチ型の縦書きの見出しは1〜3行、1行16文字まで');
      m.photos.concat([a.photo]).forEach(function (ph, i) {
        const name = i < m.photos.length ? 'モザイク型の写真' + (i + 1) : 'アーチ型の写真';
        if (ph.product && !builderTdProduct(ph.product) && !ph.image) out.push('新トップの一番上: ' + name + 'の商品ID「' + ph.product + '」が見つかりません（代わりの画像を選んでください）');
        if (!ph.product && !ph.image) out.push('新トップの一番上: ' + name + 'に商品IDか画像を入れてください');
        if (ph.image && !/^images\/[A-Za-z0-9_./-]+\.(?:jpe?g|png|webp)$/.test(ph.image)) out.push('新トップの一番上: ' + name + 'の画像の場所は images/… の形で');
      });
      need(Number.isInteger(d.layout.simple.rowsMax) && d.layout.simple.rowsMax >= 1 && d.layout.simple.rowsMax <= 20, 'すっきり案の商品の段は1〜20段');
      return out;
    }
    function builderTdPhotoRow(ph, path, label) {
      const p = builderTdProduct(ph.product), src = builderTdPhotoSrc(ph);
      return '<div class="td-ph-row">' + (src ? '<img src="' + escapeHtml(builderImg(src)) + '" alt="">' : '<span class="td-ph-none">写真なし</span>') +
        '<label class="fld"><span>' + escapeHtml(label) + ' 商品ID</span><input type="text" inputmode="numeric" data-td="' + path + '.product" value="' + escapeHtml(ph.product || '') + '" placeholder="例 48734"></label>' +
        '<label class="fld"><span>代わりの画像</span><input type="text" list="td-images" data-td="' + path + '.image" value="' + escapeHtml(ph.image || '') + '" placeholder="images/…"></label>' +
        '<small class="td-ph-name">' + (ph.product ? (p ? escapeHtml(p.title) : '<b class="bad">この商品IDはOMSにありません</b>') : '画像だけ') + '</small></div>';
    }
    function builderTopDesignForm() {
      const d = builderTd(), h = d.hero, m = h.mosaic, a = h.arch, L = d.layout;
      const radio = function (path, val, cur, text) { return '<label><input type="radio" name="' + path + '" data-td="' + path + '" value="' + val + '"' + (cur === val ? ' checked' : '') + '> ' + text + '</label>'; };
      const field = function (label, path, v, max, area) { return '<label class="fld wide"><span>' + label + '</span>' + (area ? '<textarea rows="3" maxlength="' + max + '" data-td="' + path + '">' + escapeHtml(v) + '</textarea>' : '<input type="text" maxlength="' + max + '" data-td="' + path + '" value="' + escapeHtml(v) + '">') + '</label>'; };
      const imgs = {};
      (state.builder.images || []).concat((state.builder.products || []).map(function (p) { return p.image; })).forEach(function (s) { if (s) imgs[s] = 1; });
      return '<h2>新トップの一番上（茶色の新トップ案）</h2><p class="lead">トップを開いて最初に見える写真と文字を決めます。「反映」で新サイトに入ります。写真は商品IDで選ぶと、その商品のいまの写真が出ます（商品を出さなくなったときは「代わりの画像」）。</p>' +
        '<datalist id="td-images">' + Object.keys(imgs).sort().map(function (s) { return '<option value="' + escapeHtml(s) + '">'; }).join('') + '</datalist>' +
        '<h3>はじめに出す型</h3><div class="row td-radios">' + radio('hero.type', 'mosaic', h.type, 'モザイク（写真9枚）') + radio('hero.type', 'arch', h.type, 'アーチ（写真1枚）') + '</div>' +
        '<label class="chk"><input type="checkbox" data-td="hero.visitorSwitch"' + (h.visitorSwitch ? ' checked' : '') + '> お客様の画面の右下に「Tweaks」（型を見比べるボタン）を出す</label>' +
        '<label class="chk"><input type="checkbox" data-td="hero.sampleGuide"' + (h.sampleGuide !== false ? ' checked' : '') + '> 全ページの上の黒い帯に「説明と見比べ」（説明ページへのリンク）を出す <small class="muted">外してもページ（index.html）は残ります</small></label>' +
        '<label class="fld wide"><span>ヘッダーのキャンペーンの入口の言葉（茶色のページだけ・20文字まで）</span><input type="text" maxlength="20" data-td="hero.campaignLabel" value="' + escapeHtml(h.campaignLabel === undefined ? TD_CAMPAIGN_LABEL : h.campaignLabel) + '" placeholder="' + TD_CAMPAIGN_LABEL + '"></label>' +
        '<p class="hint">押すとキャンペーンの一覧ページへ行くボタンです。例: 開催中のキャンペーン／キャンペーン・クーポン。5円でご縁・LINEやSNSのクーポン・季節のキャンペーンなどをまとめた言葉にしてください。</p>' +
        '<h3>トップの情報量</h3><div class="row td-radios">' + radio('layout.mode', 'full', L.mode, '今のまま') + radio('layout.mode', 'simple', L.mode, 'すっきり案') + '</div>' +
        '<p class="hint">すっきり案で隠す段（消さずに隠すだけ。いつでも今のままに戻せます）</p><div class="td-hide">' + TD_SECTIONS.map(function (s) { return '<label class="chk"><input type="checkbox" data-td-hide="' + s[0] + '"' + (L.simple.hide.indexOf(s[0]) >= 0 ? ' checked' : '') + '> ' + escapeHtml(s[1]) + '</label>'; }).join('') + '</div>' +
        '<label class="fld"><span>すっきり案の商品の段の数</span><input type="number" min="1" max="20" data-td="layout.simple.rowsMax" value="' + escapeHtml(L.simple.rowsMax) + '"></label>' +
        '<h3>モザイク型</h3>' + field('小見出し', 'hero.mosaic.kicker', m.kicker, 20) + field('見出し（改行できます）', 'hero.mosaic.title', m.title, 40, true) + field('ボタンの文字', 'hero.mosaic.button.text', m.button.text, 16) +
        '<div class="td-photos">' + m.photos.map(function (ph, i) { return builderTdPhotoRow(ph, 'hero.mosaic.photos.' + i, '写真' + (i + 1)); }).join('') + '</div>' +
        '<h3>アーチ型</h3>' + field('縦書きの見出し（1行ずつ、3行まで）', 'hero.arch.lines', a.lines.join('\n'), 50, true) + field('英字', 'hero.arch.en', a.en, 40) + field('説明（改行できます）', 'hero.arch.lead', a.lead, 80, true) + field('ボタンの文字', 'hero.arch.button.text', a.button.text, 16) +
        '<div class="td-photos">' + builderTdPhotoRow(a.photo, 'hero.arch.photo', '写真') + '</div>' +
        '<div class="row td-reset-row"' + (builderTdChanged() ? '' : ' hidden') + '><button type="button" data-b="td-reset">サイトの今の形に戻す</button></div>';
    }
    function builderTopDesignPreview() {
      const d = builderTd(), h = d.hero, simple = d.layout.mode === 'simple';
      const img = function (ph) { const s = builderTdPhotoSrc(ph); return s ? '<img src="' + escapeHtml(builderImg(s)) + '" alt="">' : '<i></i>'; };
      const mosaic = '<div class="td-pv td-pv-mosaic' + (h.type === 'mosaic' ? ' is-first' : '') + '"><p class="pv-note">モザイク型' + (h.type === 'mosaic' ? '（はじめに出る）' : '') + '</p><div class="td-pv-grid">' + h.mosaic.photos.map(img).join('') + '</div><div class="td-pv-copy"><small>' + escapeHtml(h.mosaic.kicker) + '</small><b>' + escapeHtml(h.mosaic.title).replace(/\n/g, '<br>') + '</b><span>' + escapeHtml(h.mosaic.button.text) + ' ↓</span></div></div>';
      const arch = '<div class="td-pv td-pv-arch' + (h.type === 'arch' ? ' is-first' : '') + '"><p class="pv-note">アーチ型' + (h.type === 'arch' ? '（はじめに出る）' : '') + '</p><div class="td-pv-archimg">' + img(h.arch.photo) + '</div><div class="td-pv-copy"><small>' + escapeHtml(h.arch.en) + '</small><b>' + h.arch.lines.map(escapeHtml).join('<br>') + '</b><p>' + escapeHtml(h.arch.lead).replace(/\n/g, '<br>') + '</p></div></div>';
      return mosaic + arch + '<p class="pv-note">トップの情報量: ' + (simple ? 'すっきり案（隠す段 ' + d.layout.simple.hide.length + '・商品の段は' + d.layout.simple.rowsMax + '段まで）' : '今のまま') + (h.visitorSwitch ? '／Tweaksボタンあり' : '') + (h.sampleGuide === false ? '／「説明と見比べ」リンクなし' : '') + '</p>';
    }
    function builderTdSet(path, v) {
      const keys = path.split('.');
      let o = builderTdOwn();
      for (let i = 0; i < keys.length - 1; i++) o = o[/^\d+$/.test(keys[i]) ? Number(keys[i]) : keys[i]];
      const last = keys[keys.length - 1];
      if (v === '' && (last === 'product' || last === 'image' || last === 'alt')) delete o[last]; else o[last] = v;
    }
    function builderTopDesignInput(el, isChange) {
      if (el.dataset.td === undefined && el.dataset.tdHide === undefined) return false;
      if (el.dataset.tdHide !== undefined) {
        if (!isChange) return true;
        const hide = builderTdOwn().layout.simple.hide, k = el.dataset.tdHide;
        if (el.checked && hide.indexOf(k) < 0) hide.push(k);
        if (!el.checked) builderTdOwn().layout.simple.hide = hide.filter(function (x) { return x !== k; });
        builderChanged(true);
        return true;
      }
      const path = el.dataset.td;
      if (el.type === 'radio') { if (isChange && el.checked) { builderTdSet(path, el.value); builderChanged(true); } return true; }
      if (el.type === 'checkbox') { if (isChange) { builderTdSet(path, el.checked); builderChanged(true); } return true; }
      if (el.type === 'number') { if (isChange) { builderTdSet(path, Math.round(Number(el.value)) || 1); builderChanged(true); } return true; }
      if (path === 'hero.arch.lines') {
        const lines = el.value.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
        builderTdSet(path, lines);
        if (isChange) el.value = lines.join('\n'); // 入力を終えたら、保存した形（空の行・前後の空白なし）に欄もそろえる
      }
      else builderTdSet(path, /\.(product|image)$/.test(path) ? el.value.trim() : el.value);
      // 商品ID・画像を変えたら写真を描き直す。文字の欄は描き直さない（描き直すと次に押したボタンや欄が消えて効かなくなるため）
      builderChanged(!!isChange && /\.(product|image)$/.test(path));
      // 「サイトの今の形に戻す」は欄を描き直さずに出し入れする
      const row = document.querySelector('.td-reset-row');
      if (row) row.hidden = !builderTdChanged();
      return true;
    }
    function builderTopDesignAction(name) {
      if (name !== 'td-reset') return false;
      state.builder.topDesign = null;
      builderChanged(true);
      return true;
    }
    // 書き出し: 直したときだけ（サイトは hero・layout を丸ごと入れて確かめる）
    function builderTopDesignExport() { return builderTdChanged() ? cloneData(builderTd()) : undefined; }
