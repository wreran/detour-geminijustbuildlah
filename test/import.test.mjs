import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';

test('Gemini Developer API imports text and images while Maps uses OAuth', async () => {
  process.env.PORT = '0';
  process.env.GEMINI_API_KEY = 'synthetic-gemini-key';
  process.env.GEMINI_MODEL = 'gemini-4-hydrogen';
  process.env.GOOGLE_CLOUD_PROJECT = 'synthetic-project';
  process.env.GOOGLE_CLOUD_ACCESS_TOKEN = 'synthetic-oauth-token';
  process.env.GEMINI_ALLOW_GLOBAL_FALLBACK = 'true';
  const localFetch = globalThis.fetch;
  const geminiParts = [];
  let throttled = false;
  let unavailableResponses = 0;
  let stalled = false;
  const imported = [
    { title: 'Synthetic museum', date: '2026-12-05' },
    { title: 'Synthetic garden', date: '2026-12-06' },
    { title: 'Synthetic gallery', date: '2026-12-07' },
    { title: 'Undated stop' },
  ];
  globalThis.fetch = async (url, options) => {
    if (url === 'https://routes.googleapis.com/directions/v2:computeRoutes') {
      assert.equal(options.headers.Authorization, 'Bearer synthetic-oauth-token');
      assert.equal(options.headers['x-goog-api-key'], undefined);
      return Response.json({ routes: [{ duration: '589s' }] });
    }
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent');
    assert.equal(options.headers['x-goog-api-key'], 'synthetic-gemini-key');
    assert.equal(options.headers.Authorization, undefined);
    const payload = JSON.parse(options.body);
    assert.equal(payload.generationConfig.responseMimeType, 'application/json');
    assert.equal(payload.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
    assert.ok(payload.generationConfig.responseSchema.properties.activities.items.properties.date);
    geminiParts.push(payload.contents[0].parts[0]);
    if (stalled) return { ok: true, json: async () => {
      await once(options.signal, 'abort');
      throw new DOMException('Response body aborted', 'AbortError');
    } };
    if (throttled) return new Response(null, { status: 429 });
    if (unavailableResponses > 0) {
      unavailableResponses--;
      return new Response(null, { status: 503 });
    }
    return Response.json({ candidates: [{ content: { parts: [
      { text: JSON.stringify({ date: '2026-12-05', activities: imported }) },
    ] } }] });
  };
  const { server } = await import('../server.mjs');
  try {
    if (!server.listening) await once(server, 'listening');
    const post = (url, body) => new Promise(resolve => {
      const json = Buffer.from(JSON.stringify(body));
      const request = Object.assign(Readable.from([json]), { url, method: 'POST', headers: {
        'content-type': 'application/json', 'content-length': String(json.length),
      } });
      let status;
      server.emit('request', request, {
        writeHead(code) { status = code; },
        end(value) { resolve({ status, body: JSON.parse(value) }); },
      });
    });
    const text = { text: '15:00 Synthetic museum' };
    const image = { mimeType: 'image/png', data: 'iVBORw0KGgo=' }; // Synthetic PNG signature for request forwarding.
    for (const input of [text, { image }]) {
      const response = await post('/api/import', input);
      assert.equal(response.status, 200);
      assert.equal(response.body.activities[0].title, 'Synthetic museum');
      assert.deepEqual(response.body.activities.map(stop => stop.date), ['2026-12-05', '2026-12-06', '2026-12-07', undefined]);
      assert.equal(response.body.date, '');
    }
    assert.deepEqual(geminiParts, [text, { inlineData: image }]);
    const route = await post('/api/walking-route', { origin: 'Cafe', destination: 'Museum' });
    assert.equal(route.status, 200);
    assert.equal(route.body.seconds, 589);
    throttled = true;
    const busy = await post('/api/import', text);
    assert.equal(busy.status, 503);
    assert.match(busy.body.error, /Google is busy/);
    assert.equal(geminiParts.length, 3);

    throttled = false;
    unavailableResponses = 1;
    const recovered = await post('/api/import', { image });
    assert.equal(recovered.status, 200);
    assert.equal(recovered.body.activities[0].title, 'Synthetic museum');
    assert.deepEqual(geminiParts.slice(3), [{ inlineData: image }, { inlineData: image }]);

    unavailableResponses = 3;
    const unavailable = await post('/api/import', text);
    assert.equal(unavailable.status, 503);
    assert.match(unavailable.body.error, /Gemini is temporarily unavailable/);
    assert.deepEqual(geminiParts.slice(5), [text, text]);

    stalled = true;
    const originalTimeout = AbortSignal.timeout;
    let shortDeadline = 40_000;
    AbortSignal.timeout = ms => originalTimeout(ms === shortDeadline ? 10 : ms);
    try {
      const timedOut = await post('/api/import', text);
      assert.equal(timedOut.status, 504);
      assert.match(timedOut.body.error, /Gemini took too long/);

      shortDeadline = 65_000;
      const expired = await post('/api/import', text);
      assert.equal(expired.status, 504);
      assert.match(expired.body.error, /Detour took too long/);
      assert.deepEqual(geminiParts.slice(7), [text, text]);
    } finally {
      AbortSignal.timeout = originalTimeout;
    }
  } finally {
    globalThis.fetch = localFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
