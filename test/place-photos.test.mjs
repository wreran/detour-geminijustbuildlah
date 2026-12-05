import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import test from 'node:test';
import { placeArt } from '../public/ui.mjs';

test('placeArt uses Google Maps photo proxy when photoName is valid and falls back safely', () => {
  const photoName = 'places/ChIJ123/photos/AXCi2Q_test-photo';
  const html = placeArt('ArtScience Museum', 'Singapore', photoName);
  assert.match(html, /src="\/api\/place-photo\?name=places%2FChIJ123%2Fphotos%2FAXCi2Q_test-photo"/);
  assert.match(html, /data-fallback-icon="gallery"/);

  const invalid = placeArt('Google Singapore', 'Singapore', '../etc/passwd');
  assert.doesNotMatch(invalid, /<img/);
  assert.match(invalid, /place-pin/);
});

test('Place photo lookup, media proxy, and Gemini import enrichment work end-to-end', async () => {
  process.env.PORT = '0';
  process.env.GEMINI_API_KEY = 'synthetic-gemini-key';
  process.env.GEMINI_MODEL = 'gemini-4-hydrogen';
  process.env.GOOGLE_CLOUD_PROJECT = 'synthetic-project';
  process.env.GOOGLE_CLOUD_ACCESS_TOKEN = 'synthetic-oauth';
  delete process.env.GOOGLE_PLACES_API_KEY;

  const savedFetch = globalThis.fetch;
  const calls = [];
  const sampleBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const galleryPhoto = 'places/ChIJGallery/photos/PhotoGallery_1';
  const museumPhoto = 'places/ChIJMuseum/photos/PhotoMuseum_2';

  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', headers: options.headers || {}, body: options.body });
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      return Response.json({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                city: 'Singapore',
                date: '2026-12-05',
                activities: [
                  { title: 'Art Science Musuem FutureWorld', place: 'ArtScience Museum', start: '14:00', end: '15:30' },
                ],
              }),
            }],
          },
        }],
      });
    }
    if (url === 'https://places.googleapis.com/v1/places/ChIJGallery') {
      assert.equal(options.headers['X-Goog-FieldMask'], 'photos');
      return Response.json({ photos: [{ name: galleryPhoto }] });
    }
    if (url === 'https://places.googleapis.com/v1/places:searchText') {
      const payload = JSON.parse(options.body);
      assert.equal(options.headers['X-Goog-FieldMask'], 'places.id,places.photos');
      if (payload.textQuery.includes('ArtScience Museum')) {
        return Response.json({ places: [{ id: 'ChIJMuseum', photos: [{ name: museumPhoto }] }] });
      }
      return Response.json({ places: [] });
    }
    if (url === `https://places.googleapis.com/v1/${galleryPhoto}/media?maxWidthPx=240&maxHeightPx=240&skipHttpRedirect=true`) {
      assert.equal(options.headers.Authorization, 'Bearer synthetic-oauth');
      return Response.json({
        name: galleryPhoto + '/media',
        photoUri: 'https://lh3.googleusercontent.com/places/synthetic-thumb',
      });
    }
    if (url === 'https://lh3.googleusercontent.com/places/synthetic-thumb') {
      assert.equal(options.headers?.Authorization, undefined);
      assert.equal(options.headers?.['x-goog-api-key'], undefined);
      return new Response(sampleBytes, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }
    throw new Error('Unexpected fetch URL: ' + url);
  };

  const { server } = await import('../server.mjs');
  try {
    if (!server.listening) await once(server, 'listening');
    const request = (url, method = 'GET', payload) => new Promise(resolve => {
      const body = payload === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(payload));
      const req = Object.assign(Readable.from(body.length ? [body] : []), {
        url, method,
        headers: payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': String(body.length) },
      });
      let status;
      let headers;
      server.emit('request', req, {
        writeHead(code, values) { status = code; headers = values; },
        end(chunk) { resolve({ status, headers, body: Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk || '') }); },
      });
    });

    // 1. Gemini import with city automatically enriches activities with Google Maps photoName
    const imported = await request('/api/import', 'POST', { text: '14:00 Art Science Musuem FutureWorld in Singapore' });
    assert.equal(imported.status, 200);
    const importBody = JSON.parse(imported.body.toString('utf8'));
    assert.equal(importBody.activities[0].photoName, museumPhoto);

    // 2. Batch photo lookup resolves by placeId and query, reusing cache for already-seen query
    const batch = await request('/api/place-photos', 'POST', {
      city: 'Singapore',
      stops: [
        { placeId: 'ChIJGallery', query: 'National Gallery' },
        { query: 'ArtScience Museum' },
        { query: 'Unknown Place Without Photo' },
      ],
    });
    assert.equal(batch.status, 200);
    assert.deepEqual(JSON.parse(batch.body.toString('utf8')), {
      photos: [galleryPhoto, museumPhoto, null],
    });

    // 3. Media proxy validates photoName strictly
    const badPhoto = await request('/api/place-photo?name=..%2Fsecret');
    assert.equal(badPhoto.status, 400);

    // 4. Media proxy fetches photo bytes via Places API and caches subsequent requests
    const firstImg = await request('/api/place-photo?name=' + encodeURIComponent(galleryPhoto));
    assert.equal(firstImg.status, 200);
    assert.equal(firstImg.headers['Content-Type'], 'image/jpeg');
    assert.deepEqual(firstImg.body, sampleBytes);

    const callCountAfterFirst = calls.length;
    const secondImg = await request('/api/place-photo?name=' + encodeURIComponent(galleryPhoto));
    assert.equal(secondImg.status, 200);
    assert.deepEqual(secondImg.body, sampleBytes);
    assert.equal(calls.length, callCountAfterFirst);
  } finally {
    globalThis.fetch = savedFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
