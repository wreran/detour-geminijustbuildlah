import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import test from 'node:test';

test('Place lookup validates input and uses a shared Google Maps session to fill the selected address', async () => {
  process.env.PORT = '0';
  process.env.GOOGLE_CLOUD_PROJECT = 'synthetic-project';
  process.env.GOOGLE_CLOUD_ACCESS_TOKEN = 'synthetic-oauth';
  delete process.env.GOOGLE_PLACES_API_KEY;
  const fetchReal = globalThis.fetch;
  const calls = [];
  const token = '4653cacc-8217-405d-a862-93205df19c67';
  globalThis.fetch = async (url, options) => {
    if (!url.startsWith('https://places.googleapis.com/')) return fetchReal(url, options);
    calls.push({ url, options });
    if (url.endsWith(':autocomplete')) return Response.json({ suggestions: [
      { queryPrediction: { text: { text: 'Unresolved query' } } },
      { placePrediction: { placeId: 'fixture-id', text: { text: 'Fixture Museum, Singapore' } } },
    ] });
    return Response.json({ formattedAddress: '1 Fixture Road, Singapore' });
  };
  const { server } = await import('../server.mjs');
  try {
    if (!server.listening) await once(server, 'listening');
    const post = (path, payload) => new Promise(resolve => {
      const body = Buffer.from(JSON.stringify(payload));
      const request = Object.assign(Readable.from([body]), {
        url: '/api/' + path, method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': String(body.length) },
      });
      let status;
      let headers;
      server.emit('request', request, {
        writeHead(code, values) { status = code; headers = values; },
        end(response) { resolve(new Response(response, { status, headers })); },
      });
    });
    assert.equal((await post('place-suggestions', { query: 'xy', token })).status, 400);
    assert.equal((await post('place-address', { id: 'not/a/place', token })).status, 400);
    assert.equal((await post('place-address', { id: 'fixture-id', token: 'bad token' })).status, 400);
    assert.equal(calls.length, 0);

    const suggestions = await post('place-suggestions', { query: 'Fixture Muse', city: 'Singapore', token });
    assert.equal(suggestions.status, 200);
    assert.deepEqual(await suggestions.json(), { suggestions: [{ id: 'fixture-id', text: 'Fixture Museum, Singapore' }] });
    assert.equal(suggestions.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(JSON.parse(calls[0].options.body), { input: 'Fixture Muse', sessionToken: token, includedRegionCodes: ['sg'] });

    const details = await post('place-address', { id: 'fixture-id', token });
    assert.equal(details.status, 200);
    assert.deepEqual(await details.json(), { address: '1 Fixture Road, Singapore', attributions: [] });
    assert.equal(calls[1].url, 'https://places.googleapis.com/v1/places/fixture-id?sessionToken=' + token);
    assert.equal(calls[1].options.method, 'GET');
    assert.equal(calls[1].options.headers['X-Goog-FieldMask'], 'formattedAddress,attributions');
    assert.ok(calls.every(({ options }) => options.headers.Authorization === 'Bearer synthetic-oauth'));
  } finally {
    globalThis.fetch = fetchReal;
    await new Promise(resolve => server.close(resolve));
  }
});
