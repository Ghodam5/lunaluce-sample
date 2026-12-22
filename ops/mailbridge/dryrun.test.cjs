'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');

test('dry run prints a tagged return mail and no translation without a key', () => {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  const out = execFileSync(process.execPath, [path.join(__dirname, 'dryrun.cjs'), path.join(__dirname, 'fixtures', 'sample-en.eml')], { env, encoding: 'utf8' });
  assert.match(out, /"category": "nameire"/);
  assert.match(out, /"translator": "none \(no key\)"/);
  assert.match(out, /X-MailBridge-Category: nameire/);
  assert.match(out, /Reply-To: buyer@example.com/);
});
