import assert from 'node:assert/strict';
import { test } from 'node:test';

test('Groq retries the next configured key before returning a completion', async () => {
  const previousEnvironment = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    GROQ_MODEL: process.env.GROQ_MODEL,
  };
  const previousFetch = globalThis.fetch;
  const requests = [];

  process.env.OPENAI_API_KEY = '';
  process.env.GEMINI_API_KEY = '';
  process.env.GROQ_API_KEY = 'groq-test-key-one,groq-test-key-two';
  process.env.GROQ_MODEL = 'openai/gpt-oss-20b';
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    if (requests.length === 1) {
      return {
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        json: async () => ({ error: { message: 'rate limit' } }),
      };
    }
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'Groq response' } }] }),
    };
  };

  try {
    const { requestAICompletion } = await import('./service.js');
    const result = await requestAICompletion({
      systemInstruction: 'Be helpful.',
      messages: [{ role: 'user', content: 'Hello' }],
    });

    assert.equal(requests.length, 2);
    assert.equal(requests[0].url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(requests[1].options.headers.Authorization, 'Bearer groq-test-key-two');
    assert.equal(JSON.parse(requests[1].options.body).model, 'openai/gpt-oss-20b');
    assert.equal(result.text, 'Groq response');
    assert.equal(result.source, 'groq-openai/gpt-oss-20b');
  } finally {
    globalThis.fetch = previousFetch;
    for (const [name, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
