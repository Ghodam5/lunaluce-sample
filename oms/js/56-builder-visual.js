// Direct editing of the preview. The existing builder owns the draft and its history.
    function builderVisualCard(card, nowIso) {
      const template = document.createElement('template');
      template.innerHTML = builderCardPreview(card, nowIso);
      const root = template.content;
      const sign = builderIsSign(card);
      const fields = sign
        ? [['.pv-sign-tx h4', 'headline', '見出し', 80], ['.pv-sign-tx p', 'text', '説明', 160]]
        : [['h4', 'title', '題名', 40], ['.pv-head p, .pv-banner p:not(.pv-badge)', 'text', '一文', 60], ['.pv-all', 'cta', 'ボタンの文字', 24]];
      fields.forEach(function ([selector, field, label, limit]) {
        const target = root.querySelector(selector);
        if (!target) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'pv-direct';
        button.dataset.pvField = field;
        button.dataset.limit = limit;
        button.dataset.label = label;
        button.setAttribute('aria-label', label + 'を編集');
        while (target.firstChild) button.appendChild(target.firstChild);
        target.appendChild(button);
      });
      const photo = root.querySelector('.pv-img img, .pv-sign-ph img');
      if (photo) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'pv-photo-edit';
        button.dataset.pvPhoto = '';
        button.textContent = '画像を選ぶ';
        photo.after(button);
      }
      return template.innerHTML;
    }

    function builderVisualBlock(card, nowIso) {
      const index = state.builder.cards.indexOf(card);
      return '<div class="pv-visual-block" data-pv-block="' + index + '">' +
        '<button type="button" draggable="true" class="pv-card-handle" data-b="select" data-type="card" data-index="' + index + '">編集・並べ替え</button>' +
        builderCardPreview(card, nowIso) + '</div>';
    }

    function builderVisualEdit(button) {
      const card = builderSelected();
      const field = button.dataset.pvField;
      const original = card[field] || '';
      const multiline = field === 'headline' || field === 'text';
      const input = document.createElement(multiline ? 'textarea' : 'input');
      let cancelled = false;
      input.className = 'pv-direct-input';
      input.maxLength = Number(button.dataset.limit);
      input.setAttribute('aria-label', button.dataset.label);
      input.value = original;
      button.replaceWith(input);
      input.focus();
      input.select();
      input.addEventListener('blur', function () {
        if (cancelled || !input.isConnected) return;
        if (input.value === original) { input.replaceWith(button); return; }
        builderInput({ dataset: { f: field }, value: input.value }, true);
      });
      input.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey)) { event.preventDefault(); input.blur(); }
        if (event.key === 'Escape') { event.preventDefault(); cancelled = true; input.replaceWith(button); button.focus(); }
      });
    }

    function builderVisualWire(host) {
      let source = null;
      host.addEventListener('click', function (event) {
        const field = event.target.closest('[data-pv-field]');
        if (field) { builderVisualEdit(field); return; }
        if (event.target.closest('[data-b="preview-overview"]')) {
          builderAction('select', { dataset: { type: 'ticker', index: 0 } });
          return;
        }
        if (event.target.closest('[data-pv-photo]')) {
          const control = host.querySelector('.imgs .img, [data-b="card-image"], [data-import="card"]');
          if (control) { control.scrollIntoView({ block: 'center' }); control.focus(); }
        }
      });
      host.addEventListener('dragstart', function (event) {
        const handle = event.target.closest('.pv-card-handle');
        if (!handle) return;
        source = Number(handle.dataset.index);
        event.dataTransfer.setData('text/plain', handle.dataset.index);
        event.dataTransfer.effectAllowed = 'move';
      });
      function targetOf(event) {
        const block = event.target.closest('[data-pv-block]');
        if (!block || source === null) return null;
        const cards = state.builder.cards;
        const index = Number(block.dataset.pvBlock);
        return index !== source && builderIsSign(cards[index]) === builderIsSign(cards[source]) ? index : null;
      }
      host.addEventListener('dragover', function (event) {
        if (targetOf(event) !== null) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }
      });
      host.addEventListener('drop', function (event) {
        const target = targetOf(event);
        if (target === null) return;
        event.preventDefault();
        const cards = state.builder.cards;
        const [card] = cards.splice(source, 1);
        cards.splice(target, 0, card);
        source = null;
        builderChanged(true);
      });
      host.addEventListener('dragend', function () { source = null; });
    }
