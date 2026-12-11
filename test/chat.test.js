const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

describe('netlify/functions/chat handler', () => {
  let server;
  let recordedRequests = [];
  let handler;

  before(async () => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        let parsedBody = null;
        if (body) {
          try {
            parsedBody = JSON.parse(body);
          } catch {
            parsedBody = body;
          }
        }
        recordedRequests.push({
          method: req.method,
          url: req.url,
          body: parsedBody,
        });

        res.setHeader('Content-Type', 'application/json');

        if (req.method === 'POST' && req.url === '/v1/threads') {
          res.end(JSON.stringify({ id: 'thread_test_123', object: 'thread' }));
          return;
        }

        if (req.method === 'POST' && req.url === '/v1/threads/thread_test_123/messages') {
          res.end(
            JSON.stringify({
              id: 'msg_user_123',
              object: 'thread.message',
              thread_id: 'thread_test_123',
              role: 'user',
              content: [{ type: 'text', text: { value: parsedBody?.content || '' } }],
            })
          );
          return;
        }

        if (req.method === 'POST' && req.url === '/v1/threads/thread_test_123/runs') {
          res.end(
            JSON.stringify({
              id: 'run_test_123',
              object: 'thread.run',
              thread_id: 'thread_test_123',
              status: 'completed',
              assistant_id: parsedBody?.assistant_id,
              max_prompt_tokens: parsedBody?.max_prompt_tokens,
              max_completion_tokens: parsedBody?.max_completion_tokens,
            })
          );
          return;
        }

        if (req.method === 'GET' && req.url === '/v1/threads/thread_test_123/runs/run_test_123') {
          res.end(
            JSON.stringify({
              id: 'run_test_123',
              object: 'thread.run',
              thread_id: 'thread_test_123',
              status: 'completed',
              assistant_id: 'asst_test_123',
            })
          );
          return;
        }

        if (req.method === 'GET' && req.url.startsWith('/v1/threads/thread_test_123/messages')) {
          res.end(
            JSON.stringify({
              object: 'list',
              data: [
                {
                  id: 'msg_assistant_123',
                  object: 'thread.message',
                  thread_id: 'thread_test_123',
                  role: 'assistant',
                  content: [{ type: 'text', text: { value: 'Hola, soy Miguel.' } }],
                },
              ],
            })
          );
          return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ error: { message: `Unhandled mock route: ${req.method} ${req.url}` } }));
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    process.env.OPENAI_API_KEY = 'test-api-key';
    process.env.OPENAI_ASSISTANT_ID = 'asst_test_123';
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${port}/v1`;

    const chatModulePath = require.resolve('../netlify/functions/chat.js');
    delete require.cache[chatModulePath];
    ({ handler } = require(chatModulePath));
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    recordedRequests = [];
  });

  it('returns 405 for non-POST methods without calling OpenAI', async () => {
    const res = await handler({ httpMethod: 'GET' }, {});
    assert.equal(res.statusCode, 405);
    assert.equal(recordedRequests.length, 0);
  });

  it('returns 400 and makes 0 OpenAI calls for structured content array injection (image_url)', async () => {
    const res = await handler(
      {
        httpMethod: 'POST',
        body: JSON.stringify({
          message: [
            {
              type: 'image_url',
              image_url: { url: 'https://example.invalid/marker.png', detail: 'high' },
            },
          ],
        }),
      },
      {}
    );
    assert.equal(res.statusCode, 400);
    assert.equal(recordedRequests.length, 0);
  });

  it('returns 400 and makes 0 OpenAI calls for oversized 50000-char string', async () => {
    const res = await handler(
      {
        httpMethod: 'POST',
        body: JSON.stringify({ message: 'a'.repeat(50000) }),
      },
      {}
    );
    assert.equal(res.statusCode, 400);
    assert.equal(recordedRequests.length, 0);
  });

  it('returns 400 and makes 0 OpenAI calls when message is missing', async () => {
    const res = await handler(
      {
        httpMethod: 'POST',
        body: JSON.stringify({}),
      },
      {}
    );
    assert.equal(res.statusCode, 400);
    assert.equal(recordedRequests.length, 0);
  });

  it('returns 400 and makes 0 OpenAI calls for invalid JSON', async () => {
    const res = await handler({ httpMethod: 'POST', body: '{not-valid-json' }, {});
    assert.equal(res.statusCode, 400);
    assert.equal(recordedRequests.length, 0);
  });

  it('returns 400 and makes 0 OpenAI calls for missing or non-string event.body', async () => {
    for (const body of [undefined, null, 123, {}]) {
      const res = await handler({ httpMethod: 'POST', body }, {});
      assert.equal(res.statusCode, 400);
      assert.equal(recordedRequests.length, 0);
    }
  });

  it('returns 400 and makes 0 OpenAI calls for non-object JSON payloads', async () => {
    for (const payload of [null, [], 'hello', 42, true]) {
      const res = await handler({ httpMethod: 'POST', body: JSON.stringify(payload) }, {});
      assert.equal(res.statusCode, 400);
      assert.equal(recordedRequests.length, 0);
    }
  });

  it('returns 400 and makes 0 OpenAI calls for non-string message types', async () => {
    for (const message of [123, true, null, { text: 'hola' }]) {
      const res = await handler({ httpMethod: 'POST', body: JSON.stringify({ message }) }, {});
      assert.equal(res.statusCode, 400);
      assert.equal(recordedRequests.length, 0);
    }
  });

  it('returns 400 and makes 0 OpenAI calls for empty or whitespace-only message', async () => {
    for (const message of ['', '   ', '\n\t  ']) {
      const res = await handler({ httpMethod: 'POST', body: JSON.stringify({ message }) }, {});
      assert.equal(res.statusCode, 400);
      assert.equal(recordedRequests.length, 0);
    }
  });

  it('returns 400 and makes 0 OpenAI calls for message exceeding 2000 characters within body byte limit', async () => {
    const res = await handler(
      {
        httpMethod: 'POST',
        body: JSON.stringify({ message: 'a'.repeat(2001) }),
      },
      {}
    );
    assert.equal(res.statusCode, 400);
    assert.equal(recordedRequests.length, 0);
  });

  it('returns 400 and makes 0 OpenAI calls for request body exceeding 16384 bytes', async () => {
    const res = await handler(
      {
        httpMethod: 'POST',
        body: JSON.stringify({ message: 'hola', padding: 'x'.repeat(17000) }),
      },
      {}
    );
    assert.equal(res.statusCode, 400);
    assert.equal(recordedRequests.length, 0);
  });

  it('returns 200 with trimmed message and explicit token caps for a valid string', async () => {
    const res = await handler(
      {
        httpMethod: 'POST',
        body: JSON.stringify({ message: '   ¿Cuál es el tema de hoy?   ' }),
      },
      {}
    );
    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.reply, 'Hola, soy Miguel.');

    assert.equal(recordedRequests.length, 5);
    assert.equal(recordedRequests[0].method, 'POST');
    assert.equal(recordedRequests[0].url, '/v1/threads');

    assert.equal(recordedRequests[1].method, 'POST');
    assert.equal(recordedRequests[1].url, '/v1/threads/thread_test_123/messages');
    assert.deepEqual(recordedRequests[1].body, {
      role: 'user',
      content: '¿Cuál es el tema de hoy?',
    });

    assert.equal(recordedRequests[2].method, 'POST');
    assert.equal(recordedRequests[2].url, '/v1/threads/thread_test_123/runs');
    assert.equal(recordedRequests[2].body.assistant_id, 'asst_test_123');
    assert.equal(typeof recordedRequests[2].body.max_prompt_tokens, 'number');
    assert.ok(recordedRequests[2].body.max_prompt_tokens >= 256);
    assert.equal(typeof recordedRequests[2].body.max_completion_tokens, 'number');
    assert.ok(recordedRequests[2].body.max_completion_tokens > 0);

    assert.equal(recordedRequests[3].method, 'GET');
    assert.equal(recordedRequests[3].url, '/v1/threads/thread_test_123/runs/run_test_123');

    assert.equal(recordedRequests[4].method, 'GET');
    assert.ok(recordedRequests[4].url.startsWith('/v1/threads/thread_test_123/messages'));
  });

  it('accepts a valid message at the exact 2000-character limit', async () => {
    const message = 'a'.repeat(2000);
    const res = await handler(
      {
        httpMethod: 'POST',
        body: JSON.stringify({ message }),
      },
      {}
    );
    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.reply, 'Hola, soy Miguel.');
    assert.equal(recordedRequests[1].body.content, message);
  });
});
