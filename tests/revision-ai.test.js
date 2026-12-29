import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../supabase/functions/revision-ai/index.ts', import.meta.url), 'utf8');
const javascript = stripTypeScriptTypes(source.replace(/^import .*;\s*/, ''));
const validPage = (number) => ({ number, title: 'Title', topic: '', content: 'Synthetic note', chinese_explanation: '' });

function setup(responses) {
  let handler;
  const requests = [];
  const queue = Array.isArray(responses) ? [...responses] : [responses];
  runInNewContext(javascript, {
    Deno: { env: { get: () => 'configured' }, serve: (fn) => { handler = fn; } },
    createClient: () => ({ auth: { getUser: async () => ({ data: { user: { email: '26206609@life.hkbu.edu.hk', email_confirmed_at: 'yes' } } }) } }),
    fetch: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      const next = queue.length > 1 ? queue.shift() : queue[0];
      if (typeof next === 'function') return next();
      return Response.json({ choices: [{ message: { content: typeof next === 'string' ? next : JSON.stringify(next) } }] });
    },
    Response, AbortSignal, console
  });
  return {
    requests,
    send: (body) => handler(new Request('https://example.test', {
      method: 'POST', headers: { Authorization: 'Bearer test' }, body: JSON.stringify(body)
    }))
  };
}

test('Edge Function accepts and preserves ten synthetic text pages', async () => {
  const pages = Array.from({ length: 10 }, (_, index) => ({ number: index + 1, text: 'Synthetic page.' }));
  const service = setup({ pages: pages.map(({ number }) => validPage(number)) });
  const response = await service.send({ action: 'analyze_batch', pages });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).pages.map((page) => page.number), pages.map((page) => page.number));
  assert.equal(service.requests[0].max_tokens, 10000);
  assert.deepEqual(service.requests[0].reasoning, { effort: 'low' });
});

test('Edge Function rejects invalid batch requests before calling the provider', async () => {
  const service = setup({});
  for (const pages of [[], Array.from({ length: 11 }, (_, i) => ({ number: i + 1, text: 'x' })),
    [{ number: 1, text: 'x' }, { number: 1, text: 'x' }], [{ number: 1, text: '' }],
    [{ number: 1, text: 'x'.repeat(40001) }]]) {
    assert.equal((await service.send({ action: 'analyze_batch', pages })).status, 400);
  }
  assert.equal(service.requests.length, 0);
});

test('Edge Function rejects missing, reordered or incomplete AI pages', async () => {
  const pages = [{ number: 1, text: 'One' }, { number: 2, text: 'Two' }];
  for (const result of [{ pages: [validPage(1)] }, { pages: [validPage(2), validPage(1)] },
    { pages: [validPage(1), { ...validPage(2), title: '' }] }]) {
    const response = await setup(result).send({ action: 'analyze_batch', pages });
    assert.equal(response.status, 502);
  }
});

test('Edge Function raises image token limit and retries once when first response is empty', async () => {
  const note = { title: 'Slide 3', topic: 'Memory', content: 'Cache hierarchy notes', chinese_explanation: '快取階層' };
  const service = setup([
    () => Response.json({ choices: [{ finish_reason: 'length', message: { content: null } }] }),
    () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: `Here is the note:\n\`\`\`json\n${JSON.stringify(note)}\n\`\`\`` } }] })
  ]);
  const response = await service.send({ action: 'analyze', image: 'data:image/jpeg;base64,AAAA' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), note);
  assert.equal(service.requests.length, 2);
  assert.equal(service.requests[0].max_tokens, 4096);
  assert.deepEqual(service.requests[0].reasoning, { effort: 'low' });
  assert.equal(service.requests[1].max_tokens, 6000);
  assert.deepEqual(service.requests[1].reasoning, { effort: 'minimal' });
});
