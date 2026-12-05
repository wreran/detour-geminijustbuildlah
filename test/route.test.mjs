import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { once } from 'node:events';

test('walking endpoint validates coordinates and sends a Maps latLng waypoint; manual addresses still work', async () => {
  process.env.PORT = '0';
  process.env.GOOGLE_CLOUD_PROJECT = 'synthetic-test-project';
  process.env.GOOGLE_CLOUD_ACCESS_TOKEN = 'synthetic-test-token';
  process.env.GOOGLE_MAPS_BROWSER_KEY = 'synthetic-browser-key';
  const originalFetch = globalThis.fetch;
  const calls = [];
  const fieldMasks = [];
  let bikeUnavailable = false;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://routes.googleapis.com/directions/v2:computeRoutes');
    calls.push(JSON.parse(options.body));
    fieldMasks.push(options.headers['X-Goog-FieldMask']);
    assert.equal(options.headers.Authorization, 'Bearer synthetic-test-token');
    const missing = bikeUnavailable && calls.at(-1).travelMode === 'BICYCLE';
    return { ok: true, json: async () => ({ routes: missing ? [] : [{ duration: '589s', polyline: { encodedPolyline: 'synthetic-path' } }] }) };
  };
  const { server } = await import('../server.mjs');
  if (!server.listening) await once(server, 'listening');
  const request = (body, url = '/api/walking-route') => new Promise(resolve => {
    const json = JSON.stringify(body);
    const req = Readable.from([Buffer.from(json)]);
    Object.assign(req, { url, method: 'POST', headers: {
      'content-type': 'application/json', 'content-length': String(Buffer.byteLength(json)),
    } });
    let status;
    server.emit('request', req, {
      writeHead(code) { status = code; },
      end(value) { resolve({ status, body: JSON.parse(value) }); },
    });
  });
  try {
    const origin = { latitude: 1.3, longitude: 103.8 };
    const valid = await request({ origin, destination: 'Synthetic museum, Singapore' });
    assert.equal(valid.status, 200);
    assert.equal(valid.body.seconds, 589);
    assert.equal(valid.body.encodedPath, undefined);
    assert.equal(fieldMasks[0], 'routes.duration');
    assert.deepEqual(calls[0].origin, { location: { latLng: origin } });
    for (const point of [{ latitude: 91, longitude: 103.8 }, { latitude: 1.3, longitude: -181 },
      { latitude: '1.3', longitude: 103.8 }, {}]) {
      assert.equal((await request({ origin: point, destination: 'Museum' })).status, 400);
    }
    assert.equal(calls.length, 1);
    assert.equal((await request({ origin: 'Synthetic cafe', destination: 'Synthetic museum' })).status, 200);
    assert.deepEqual(calls[1].origin, { address: 'Synthetic cafe' });
    const departureTime = new Date().toISOString();
    const endpoints = { origin, destination: 'Synthetic museum, Singapore' };
    for (const [mode, value] of Object.entries({
      driving: 'DRIVE', 'two-wheeler': 'TWO_WHEELER', transit: 'TRANSIT', walking: 'WALK', bicycling: 'BICYCLE',
    })) {
      const response = await request({ ...endpoints, mode, departureTime }, '/api/route');
      assert.equal(response.status, 200);
      assert.equal(response.body.seconds, 589);
      assert.equal(response.body.encodedPath, 'synthetic-path');
      assert.equal(fieldMasks.at(-1), 'routes.duration,routes.polyline.encodedPolyline');
      assert.equal(calls.at(-1).travelMode, value);
      assert.equal(calls.at(-1).departureTime, mode === 'transit' ? departureTime : undefined);
    }
    const previous = calls.length;
    assert.equal((await request({ ...endpoints, mode: 'fastest' }, '/api/route')).status, 400);
    assert.equal((await request({ ...endpoints, mode: 'transit', departureTime: 'not-a-date' }, '/api/route')).status, 400);
    assert.equal(calls.length, previous);
    bikeUnavailable = true;
    const batch = await request({ ...endpoints, departureTime }, '/api/routes');
    assert.equal(batch.status, 200);
    assert.deepEqual(Object.keys(batch.body.routes), ['driving', 'two-wheeler', 'transit', 'walking']);
    assert.deepEqual(batch.body.unavailable, ['bicycling']);
    assert.equal(batch.body.routes.walking.encodedPath, 'synthetic-path');
    const batchCalls = calls.slice(previous);
    assert.deepEqual(new Set(batchCalls.map(call => call.travelMode)), new Set(['DRIVE', 'WALK', 'TWO_WHEELER', 'TRANSIT', 'BICYCLE']));
    assert.equal(batchCalls.length, 5);
    assert.equal(batchCalls.find(call => call.travelMode === 'TRANSIT').departureTime, departureTime);
    assert.equal((await request({ ...endpoints, origin: { latitude: 91, longitude: 1 } }, '/api/routes')).status, 400);
    assert.equal(calls.length, previous + 5);
    const read = url => new Promise(resolve => {
      let headers;
      server.emit('request', { url, method: 'GET' }, {
        writeHead(code, values) { headers = values; assert.equal(code, 200); },
        end(body) { resolve({ headers, body: String(body) }); },
      });
    });
    const config = await read('/api/map-config');
    assert.deepEqual(JSON.parse(config.body), { browserKey: 'synthetic-browser-key' });
    assert.equal(config.headers['Cache-Control'], 'no-store');
    const page = await read('/');
    const [,nonce] = page.body.match(/<style nonce="([^"]+)"/);
    assert.ok(page.body.includes('<script nonce="' + nonce + '" type="module"'));
    assert.ok(page.headers['Content-Security-Policy'].includes("'nonce-" + nonce + "' 'strict-dynamic'"));
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
