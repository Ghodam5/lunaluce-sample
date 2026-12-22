'use strict';
// Translation via the Anthropic Messages API. Needs ANTHROPIC_API_KEY in the environment; never prints it.
function makeAnthropicTranslator(apiKey, model) {
  return async (text, language) => {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        messages: [{ role: 'user', content: `Translate the following ${language} customer email into natural Japanese. Keep placeholders like [[EMAIL_1]] exactly as they are. Output only the translation.\n\n${text}` }],
      }),
    });
    if (!res.ok) throw new Error(`translation failed: HTTP ${res.status}`);
    const json = await res.json();
    return json.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
  };
}

module.exports = { makeAnthropicTranslator };
