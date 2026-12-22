'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { makeGoogleTranslator, translatorFromEnv } = require('./translator.cjs');

test('Google: key in header, placeholders protected, line breaks and symbols restored', async (t) => {
  let sent;
  t.mock.method(global, 'fetch', async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return { ok: true, json: async () => ({ data: { translations: [{ translatedText: 'こんにちは<br><span translate="no">[[EMAIL_1]]</span> &amp; &#39;A&#39; &lt;B&gt;' }] } }) };
  });
  const out = await makeGoogleTranslator('dummy-key')('Hello\r\n[[EMAIL_1]] & <B>');
  assert.equal(out, "こんにちは\n[[EMAIL_1]] & 'A' <B>");
  assert.equal(sent.body.q, 'Hello<br><span translate="no">[[EMAIL_1]]</span> &amp; &lt;B&gt;');
  assert.equal(sent.init.headers['x-goog-api-key'], 'dummy-key');
  assert.ok(!sent.url.includes('dummy-key'));
});

test('no key means no translator', () => assert.equal(translatorFromEnv({}), null));
