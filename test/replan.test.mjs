import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { detectRisk, replanContext, validateProposal } from '../public/replan.mjs';

const local = { date: '2026-12-05', time: '14:43' };
const stop = (id, start, end, scheduling) => ({
  id, title: id, place: id, start, end, scheduling, booking: 'unknown', done: false,
});
const trip = { city: 'Singapore', date: local.date, timezone: 'Asia/Singapore', revision: 7, activities: [
  stop('cafe', '14:35', '14:55', 'flexible'),
  stop('museum', '15:00', '15:45', 'fixed'),
  stop('gallery', '17:00', '17:30', 'unknown'),
] };
const proposal = { baseRevision: 7, anchorId: 'museum', activityId: 'cafe', start: '16:00', end: '16:20' };
const route = { id: 'museum', seconds: 300 };
const legs = ['to-commitment', 'after-commitment', 'to-following-stop'];
const evidence = legs.map(id => ({ id, seconds: 300, source: 'google-maps' }));

test('risk is deterministic and validation protects fixed, booked, and unknown stops', () => {
  assert.equal(detectRisk(trip, local, route).deadline.time, '14:45');
  assert.equal(detectRisk(trip, { ...local, time: '14:10' }, route), null);
  assert.equal(detectRisk(trip, { ...local, time: '14:46' }, route).late, true);
  assert.equal(detectRisk(trip, local, { ...route, id: 'gallery' }), null);
  const context = replanContext(trip, local);
  assert.equal(validateProposal(trip, local, context, proposal, evidence), true);
  for (const invalid of [
    { baseRevision: 6 }, { activityId: 'museum' }, { activityId: 'gallery' }, { end: '16:15' },
    { start: '15:55', end: '16:15' }, { start: '16:30', end: '16:50' }, { start: '16:45', end: '17:05' },
  ]) assert.equal(validateProposal(trip, local, context, { ...proposal, ...invalid }, evidence), false);
  assert.equal(validateProposal(trip, local, context, proposal, evidence.slice(0, 2)), false);
  assert.equal(validateProposal(trip, { ...local, time: '14:46' }, context, proposal, evidence), false);
  for (const constraint of [{ booking: 'confirmed' }, { scheduling: 'unknown' }]) {
    const protectedTrip = structuredClone(trip);
    Object.assign(protectedTrip.activities[0], constraint);
    assert.equal(replanContext(protectedTrip, local).move, null);
  }
  const unconfirmed = structuredClone(trip);
  unconfirmed.activities[0].scheduling = 'unknown';
  assert.equal(detectRisk(unconfirmed, local, route).anchor.id, 'museum');
  assert.equal(detectRisk(unconfirmed, local, route).move, null);
  const addedByChat = structuredClone(trip);
  Object.assign(addedByChat.activities[0], { place: '', placeId: 'ChIJFixture' });
  assert.equal(detectRisk(addedByChat, local, route).move.id, 'cafe');
});

test('replan executes bounded Gemini function calls and approval fetches fresh walking evidence', async () => {
  process.env.PORT = '0';
  process.env.GEMINI_API_KEY = 'synthetic-gemini-key';
  process.env.GOOGLE_CLOUD_PROJECT = 'synthetic-project';
  process.env.GOOGLE_CLOUD_ACCESS_TOKEN = 'synthetic-oauth-token';
  const originalFetch = globalThis.fetch;
  const calls = [];
  let routes = [];
  let slow = false;
  let invalidTool = false;
  const callPart = legId => ({ functionCall: { name: 'checkWalkingRoute', args: { legId }, id: legId } });
  const firstTurn = { role: 'model', parts: [{ ...callPart(legs[0]), thoughtSignature: 'opaque-signature' }] };
  const secondTurn = { role: 'model', parts: legs.slice(1).map(callPart) };
  globalThis.fetch = async (url, options) => {
    const input = JSON.parse(options.body);
    if (url.includes('routes.googleapis.com')) {
      assert.equal(options.headers.Authorization, 'Bearer synthetic-oauth-token');
      assert.equal(input.travelMode, 'WALK');
      routes.push(input);
      return Response.json({ routes: [{ duration: slow ? '1500s' : '300s' }] });
    }
    assert.match(url, /generativelanguage\.googleapis\.com.*:generateContent$/);
    assert.equal(options.headers['x-goog-api-key'], 'synthetic-gemini-key');
    calls.push(input);
    if (invalidTool) return Response.json({ candidates: [{ content: {
      role: 'model', parts: [callPart('not-an-itinerary-leg')],
    } }] });
    if (calls.length === 1) {
      assert.equal(input.toolConfig.functionCallingConfig.mode, 'ANY');
      assert.deepEqual(input.tools[0].functionDeclarations[0].parameters.properties.legId.enum, legs);
      return Response.json({ candidates: [{ content: firstTurn }] });
    }
    assert.deepEqual(input.contents[1], firstTurn);
    assert.deepEqual(input.contents[2].parts.map(part => part.functionResponse.id), legs.slice(0, 1));
    assert.equal(input.contents[2].parts[0].functionResponse.response.seconds, 300);
    if (calls.length === 2) {
      assert.deepEqual(input.tools[0].functionDeclarations[0].parameters.properties.legId.enum, legs.slice(1));
      return Response.json({ candidates: [{ content: secondTurn }] });
    }
    assert.deepEqual(input.contents[3], secondTurn);
    assert.deepEqual(input.contents[4].parts.map(part => part.functionResponse.id), legs.slice(1));
    assert.equal(input.tools, undefined);
    assert.ok(input.generationConfig.responseSchema);
    return Response.json({ candidates: [{ content: { role: 'model', parts: [
      { thought: true, text: 'internal reasoning' },
      { text: JSON.stringify({
        status: 'proposal', activityId: 'cafe', start: '16:00', end: '16:20',
        reason: 'Leave for the museum first.', tradeOff: 'Coffee moves to later in the afternoon.',
      }) },
    ] } }] });
  };
  const { server } = await import('../server.mjs');
  const request = (url, body) => new Promise(resolve => {
    const json = Buffer.from(JSON.stringify(body));
    const req = Object.assign(Readable.from([json]), { url, method: 'POST', headers: {
      'content-type': 'application/json', 'content-length': String(json.length),
    } });
    let status;
    server.emit('request', req, {
      writeHead(code) { status = code; },
      end(value) { resolve({ status, body: JSON.parse(value) }); },
    });
  });
  try {
    if (!server.listening) await once(server, 'listening');
    const origin = { latitude: 1.29, longitude: 103.85 };
    const input = { trip, local, origin, anchorId: 'museum' };
    const proposed = await request('/api/replan', input);
    assert.equal(proposed.status, 200);
    assert.equal(proposed.body.status, 'proposal');
    assert.deepEqual(routes[0].origin, { location: { latLng: origin } });
    assert.deepEqual(routes.slice(1).map(item => item.destination.address), ['cafe, Singapore', 'gallery, Singapore']);
    assert.equal(proposed.body.evidence.length, 3);
    assert.ok(proposed.body.evidence.every(item => item.source === 'google-maps' && item.checkedAt));
    const verify = { ...input, proposal: proposed.body.proposal };
    const approved = await request('/api/replan/verify', verify);
    assert.equal(approved.body.status, 'verified');
    assert.equal(routes.length, 6);
    slow = true;
    const delayed = await request('/api/replan/verify', verify);
    assert.equal(delayed.body.status, 'no-feasible-change');
    assert.equal(routes.length, 9);
    const stale = await request('/api/replan/verify', { ...verify, trip: { ...trip, revision: 8 } });
    assert.equal(stale.status, 409);
    assert.equal(routes.length, 9);
    assert.equal(calls.length, 3);

    invalidTool = true;
    routes = [];
    const rejected = await request('/api/replan', input);
    assert.equal(rejected.body.status, 'no-feasible-change');
    assert.equal(routes.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
