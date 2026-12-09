import test from 'node:test';
import assert from 'node:assert/strict';
import { createRetryState, TRANSIENT_STATUS } from '../scripts/lib/ai-retry.mjs';

const err = (status) => { const e = new Error('HTTP ' + status); e.status = status; return e; };

test('a 503 is retried three times with growing waits, then the model cools down', async () => {
  const waits = [];
  const s = createRetryState({ sleep: async ms => waits.push(ms) });
  let calls = 0;
  await assert.rejects(() => s.run('gemini:x', async () => { calls++; throw err(503); }));
  assert.equal(calls, 3);
  assert.deepEqual(waits, [2000, 6000]);
  assert.ok(s.cooling.has('gemini:x'));
});

test('a non-transient error is not retried', async () => {
  const s = createRetryState({ sleep: async () => {} });
  let calls = 0;
  await assert.rejects(() => s.run('gemini:x', async () => { calls++; throw err(400); }), /400/);
  assert.equal(calls, 1);
  assert.equal(s.cooling.has('gemini:x'), false);
});

test('a transient error followed by success returns the value', async () => {
  const s = createRetryState({ sleep: async () => {} });
  let calls = 0;
  const out = await s.run('gemini:x', async () => { calls++; if (calls < 3) throw err(503); return 'ok'; });
  assert.equal(out, 'ok');
  assert.equal(calls, 3);
  assert.equal(s.cooling.has('gemini:x'), false);
});

test('the attempt index lets a caller rotate keys', async () => {
  const keys = ['k1', 'k2'];
  const used = [];
  const s = createRetryState({ sleep: async () => {} });
  await assert.rejects(() => s.run('gemini:x', async (i) => { used.push(keys[Math.min(i, keys.length - 1)]); throw err(503); }));
  assert.deepEqual(used, ['k1', 'k2', 'k2']);
});

test('waits stop once the sleep budget is spent', async () => {
  const waits = [];
  const s = createRetryState({ sleep: async ms => waits.push(ms), budgetMs: 2000 });
  await assert.rejects(() => s.run('gemini:x', async () => { throw err(503); }));
  assert.deepEqual(waits, [2000]);
});

test('status set covers the transient provider codes', () => {
  for (const c of [429, 500, 502, 503, 504]) assert.ok(TRANSIENT_STATUS.has(c));
  assert.equal(TRANSIENT_STATUS.has(404), false);
});
