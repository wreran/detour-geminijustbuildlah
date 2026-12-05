import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import test from 'node:test';

test('Ticket import handles ZIPs and direct files with shared matching and original retention', async () => {
  process.env.PORT = '0';
  process.env.GEMINI_API_KEY = 'synthetic-gemini-key';
  const localFetch = globalThis.fetch;
  const results = { documents: [
    { number: 1, kind: 'ticket', title: 'Gallery admission', date: '2026-12-05', time: '15:00', stop: 1 },
    { number: 2, kind: 'booking', date: '2026-12-05', time: '19:00', stop: 1 },
    { number: 3, kind: 'other', stop: 1 },
  ] };
  let calls = 0;
  let fail = false;
  let expectedTypes = ['application/pdf', 'image/png', 'application/pdf'];
  globalThis.fetch = async (url, options) => {
    assert.match(url, /^https:\/\/generativelanguage\.googleapis\.com\//);
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload.contents[0].parts.filter(part => part.inlineData).map(part => part.inlineData.mimeType),
      expectedTypes);
    calls++;
    return fail ? new Response(null, { status: 429 })
      : Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(results) }] } }] });
  };
  const { server } = await import('../server.mjs');
  try {
    if (!server.listening) await once(server, 'listening');
    const archive = (await readFile(new URL('../public/sample-documents.zip', import.meta.url))).toString('base64');
    const stops = [{ title: 'National Gallery timed entry', date: '2026-12-05', start: '15:00' }];
    const upload = input => new Promise(resolve => {
      const json = Buffer.from(JSON.stringify(input));
      const request = Object.assign(Readable.from([json]), {
        url: '/api/documents/import', method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': String(json.length) },
      });
      let status;
      server.emit('request', request, {
        writeHead(code) { status = code; },
        end(body) { resolve({ status, body: JSON.parse(body) }); },
      });
    });

    const success = await upload({ archive, stops });
    assert.equal(success.status, 200);
    assert.deepEqual(success.body.files.map(file => file.suggestedStop), [1, undefined, undefined]);
    assert.deepEqual(success.body.files.map(file => file.kind), ['ticket', 'booking', 'other']);
    assert.equal(Buffer.from(success.body.files[0].data, 'base64').subarray(0, 5).toString(), '%PDF-');
    assert.match(success.body.files[1].id, /^[a-f0-9]{64}$/);
    assert.equal(calls, 1);

    fail = true;
    const unavailable = await upload({ archive, stops });
    assert.equal(unavailable.status, 200);
    assert.equal(unavailable.body.analysisUnavailable, true);
    assert.deepEqual(unavailable.body.files.map(file => file.id), success.body.files.map(file => file.id));
    assert.equal(calls, 2);

    const invalid = await upload({ archive: Buffer.from('this is not a ZIP').toString('base64'), stops });
    assert.equal(invalid.status, 422);
    assert.match(invalid.body.error, /ZIP could not be read/);
    assert.equal(calls, 2);

    fail = false;
    expectedTypes = ['application/pdf', 'image/png', 'image/jpeg'];
    const jpeg = (await readFile(new URL('../public/national-gallery.jpg', import.meta.url))).toString('base64');
    const direct = await upload({ stops, files: [
      { name: 'Ticket.PDF', data: success.body.files[0].data },
      { name: 'Booking.png', data: success.body.files[1].data },
      { name: 'Gallery.jpeg', data: jpeg },
      { name: 'Duplicate.pdf', data: success.body.files[0].data },
      { name: 'Wrong type.jpg', data: success.body.files[0].data },
    ] });
    assert.equal(direct.status, 200);
    assert.deepEqual(direct.body.files.map(file => file.mimeType), expectedTypes);
    assert.equal(direct.body.files[0].id, success.body.files[0].id);
    assert.equal(direct.body.files[0].suggestedStop, 1);
    assert.equal(direct.body.files[2].data, jpeg);
    assert.deepEqual(direct.body.skipped.map(file => file.reason), ['Duplicate file', 'File content does not match its type']);
    assert.equal(calls, 3);
  } finally {
    globalThis.fetch = localFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
