const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/chat.js');

function responseMock() {
  return {
    statusCode: 200,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.rawBody = body; }
  };
}

test('chat endpoint rejects methods other than POST', async () => {
  const res = responseMock();
  await handler({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, 'POST');
});

test('chat endpoint responds with configuration guidance when the key is missing', async () => {
  const oldKey = process.env.AI_API_KEY;
  delete process.env.AI_API_KEY;
  const res = responseMock();
  await handler({ method: 'POST', headers: { 'x-forwarded-for': 'test-no-key' }, body: { messages: [{ role: 'user', content: 'Hi' }] } }, res);
  assert.equal(res.statusCode, 503);
  assert.match(res.body.error, /not configured/i);
  if (oldKey !== undefined) process.env.AI_API_KEY = oldKey;
});

test('chat endpoint validates messages before contacting the provider', async () => {
  const oldKey = process.env.AI_API_KEY;
  process.env.AI_API_KEY = 'test-only-key';
  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error('fetch should not be called'); };
  const res = responseMock();
  await handler({ method: 'POST', headers: { 'x-forwarded-for': 'test-invalid' }, body: { messages: [{ role: 'system', content: 'No' }] } }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /invalid/i);
  global.fetch = originalFetch;
  if (oldKey === undefined) delete process.env.AI_API_KEY; else process.env.AI_API_KEY = oldKey;
});

test('chat endpoint returns a provider-generated reply', async () => {
  const oldKey = process.env.AI_API_KEY;
  const originalFetch = global.fetch;
  process.env.AI_API_KEY = 'test-only-key';
  global.fetch = async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.instructions.includes('Linear Algebra'), true);
    assert.equal(payload.input[payload.input.length - 1].content, 'Explain a determinant.');
    return { ok: true, json: async () => ({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'A determinant is a scalar associated with a square matrix.' }] }] }) };
  };
  const res = responseMock();
  await handler({ method: 'POST', headers: { 'x-forwarded-for': 'test-success' }, body: { messages: [{ role: 'user', content: 'Explain a determinant.' }] } }, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body.reply, /scalar/i);
  global.fetch = originalFetch;
  if (oldKey === undefined) delete process.env.AI_API_KEY; else process.env.AI_API_KEY = oldKey;
});


test('chat endpoint enforces the serialized request size limit', async () => {
  const oldKey = process.env.AI_API_KEY;
  process.env.AI_API_KEY = 'test-only-key';
  const content = 'x'.repeat(4000);
  const messages = Array.from({ length: 6 }, (_, index) => ({ role: index === 5 ? 'user' : 'assistant', content }));
  const res = responseMock();
  await handler({ method: 'POST', headers: { 'x-forwarded-for': 'test-size' }, body: { messages } }, res);
  assert.equal(res.statusCode, 413);
  if (oldKey === undefined) delete process.env.AI_API_KEY; else process.env.AI_API_KEY = oldKey;
});

test('chat completions compatibility mode can be selected by environment', async () => {
  const oldKey = process.env.AI_API_KEY;
  const oldMode = process.env.AI_API_MODE;
  const originalFetch = global.fetch;
  process.env.AI_API_KEY = 'test-only-key';
  process.env.AI_API_MODE = 'chat_completions';
  global.fetch = async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.messages[0].role, 'system');
    assert.equal(payload.messages[payload.messages.length - 1].content, 'Define a transpose.');
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'A transpose exchanges rows and columns.' } }] }) };
  };
  const res = responseMock();
  await handler({ method: 'POST', headers: { 'x-forwarded-for': 'test-chat-completions' }, body: { messages: [{ role: 'user', content: 'Define a transpose.' }] } }, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.body.reply, /rows and columns/i);
  global.fetch = originalFetch;
  if (oldKey === undefined) delete process.env.AI_API_KEY; else process.env.AI_API_KEY = oldKey;
  if (oldMode === undefined) delete process.env.AI_API_MODE; else process.env.AI_API_MODE = oldMode;
});
