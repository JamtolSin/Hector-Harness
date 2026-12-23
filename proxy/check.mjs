import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const url = 'http://127.0.0.1:10100/v1';
const model = 'mistral-vibe-acp/vibe';
const token = readFileSync(new URL('./.local/token', import.meta.url), 'utf8').trim();
const headers = { authorization: 'Bearer ' + token };
const models = await fetch(url + '/models', { headers });
assert.equal(models.status, 200);
const ids = (await models.json()).data.map(row => row.id);
console.log('Models', ids.slice(0, 8));
assert.ok(ids.includes(model));
const reply = await fetch(url + '/chat/completions', {
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply only with OK.' }] }),
  signal: AbortSignal.timeout(120000),
});
const body = await reply.json();
console.log('Chat', reply.status, body.error ?? body.choices?.[0]?.message?.content);
assert.ok(reply.ok && body.choices?.[0]?.message?.content?.trim());
