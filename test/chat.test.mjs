import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { chatRoutesFit, prepareChatPlan } from '../public/chat-plan.mjs';

const local = { date: '2026-12-05', time: '13:10' };
const trip = { city: 'Singapore', timezone: 'Asia/Singapore', date: local.date, revision: 4,
  preferences: 'Prefer quiet coffee shops', activities: [
    { id: 'museum', title: 'Museum', place: 'National Gallery Singapore', start: '14:00', end: '15:00',
      scheduling: 'fixed', booking: 'confirmed', done: false },
    { id: 'shop', title: 'Shopping', place: 'Shopping centre', start: '15:30', end: '16:00',
      scheduling: 'flexible', booking: 'unknown', done: false },
  ] };
const position = { latitude: 1.2843, longitude: 103.8514 };
const cafeId = 'Fixture_Cafe';
const add = { kind: 'add', id: 'detour-cafe', placeId: cafeId, title: 'Coffee break', start: '13:25', end: '13:45' };
const move = { kind: 'reschedule', id: 'shop', start: '15:45', end: '16:15' };

test('chat changes preserve protected stops and require current travel evidence', () => {
  const proposal = { baseRevision: 4, changes: [add, move] };
  const plan = prepareChatPlan(trip, local, proposal);
  assert.equal(plan.error, undefined);
  assert.equal(plan.activities[0].booking, 'unknown');
  assert.equal(plan.activities[0].placeId, cafeId);
  assert.deepEqual(plan.activities[1], trip.activities[0]);
  assert.equal(plan.activities[2].start, '15:45');
  const evidence = plan.legs.map(leg => ({ id: leg.id, source: 'google-maps', seconds: 300 }));
  assert.equal(chatRoutesFit(plan, evidence), true);
  assert.equal(chatRoutesFit(plan, evidence.slice(1)), false);
  assert.equal(chatRoutesFit(plan, [{ ...evidence[0], seconds: 600 }, ...evidence.slice(1)]), false);
  assert.match(prepareChatPlan(trip, { ...local, time: '13:26' }, proposal).error, /past/);
  assert.match(prepareChatPlan({ ...trip, revision: 5 }, local, proposal).error, /changed/);
  for (const changes of [[{ ...move, id: 'museum' }], [{ ...add, end: '14:01' }], [{ ...move, end: '16:20' }]]) {
    assert.ok(prepareChatPlan(trip, local, { ...proposal, changes }).error);
  }
  const booked = { ...trip, activities: [trip.activities[0], { ...trip.activities[1], booking: 'confirmed' }] };
  assert.match(prepareChatPlan(booked, local, proposal).error, /protected/);
});

test('chat streams actual tool stages, grounds a combined proposal, and checks routes again on acceptance', async () => {
  Object.assign(process.env, { PORT: '0', GEMINI_API_KEY: 'fixture', GOOGLE_CLOUD_PROJECT: 'fixture',
    GOOGLE_CLOUD_ACCESS_TOKEN: 'fixture-oauth' });
  const savedFetch = globalThis.fetch;
  let geminiCount = 0;
  let routes = 0;
  let slow = false;
  const signature = 'test-opaque-signature';
  const routeCall = (from, to) => ({ functionCall: { id: from + to, name: 'calculateWalkingRoute', args: { from, to } } });
  const model = parts => Response.json({ candidates: [{ content: { role: 'model', parts } }] });
  globalThis.fetch = async (url, options) => {
    const input = JSON.parse(options.body);
    if (url.startsWith('https://places.googleapis.com')) {
      assert.equal(options.headers.Authorization, 'Bearer fixture-oauth');
      assert.equal(input.textQuery, 'quiet cafe, Singapore');
      assert.deepEqual(input.locationBias.circle.center, position);
      return Response.json({ places: [{ id: cafeId, displayName: { text: 'Fixture Cafe' }, formattedAddress: 'Singapore' }] });
    }
    if (url.startsWith('https://routes.googleapis.com')) {
      routes++;
      assert.equal(input.travelMode, 'WALK');
      if (routes === 1) {
        assert.deepEqual(input.origin, { location: { latLng: position } });
        assert.deepEqual(input.destination, { placeId: cafeId });
      }
      return Response.json({ routes: [{ duration: slow ? '1500s' : '300s' }] });
    }
    geminiCount++;
    const context = JSON.parse(input.contents[0].parts[0].text);
    assert.deepEqual(context.browserTime, local);
    assert.deepEqual(context.currentCoordinates, position);
    assert.deepEqual(context.fixedCommitments, ['museum']);
    assert.equal(context.trip.preferences, trip.preferences);
    assert.equal(context.recent[0].text, 'An earlier question');
    if (geminiCount === 1) return model([{ thoughtSignature: signature,
      functionCall: { name: 'searchPlaces', id: 'search', args: { query: 'quiet cafe' } } }]);
    assert.equal(input.contents[1].parts[0].thoughtSignature, signature);
    assert.equal(input.contents[2].parts[0].functionResponse.response.places[0].id, cafeId);
    if (geminiCount === 2) return model([routeCall('current', 'place:' + cafeId),
      routeCall('place:' + cafeId, 'activity:museum')]);
    if (geminiCount === 3) {
      assert.equal(input.contents[4].parts[0].functionResponse.response.seconds, 300);
      return model([{ text: 'Ready to suggest a change.' }]);
    }
    assert.ok(input.generationConfig.responseSchema);
    if (context.question === 'How long is the walk?') {
      return model([{ text: JSON.stringify({ message: 'The walk takes five minutes.' }) }]);
    }
    return model([{ text: JSON.stringify({ message: 'Coffee fits before the museum.', changes: [
      { ...add, reason: 'Keep time for the walk to the museum.' },
      { ...move, activityId: 'shop', reason: 'Leave extra time after the museum.' },
    ] }) }]);
  };
  const { server } = await import('../server.mjs');
  const request = (url, body) => new Promise(resolve => {
    const data = Buffer.from(JSON.stringify(body));
    const request = Object.assign(Readable.from([data]), { url, method: 'POST', headers: {
      'content-type': 'application/json', 'content-length': String(data.length),
    } });
    const writes = [];
    let status;
    server.emit('request', request, {
      writeHead(code) { status = code; },
      write(chunk) { writes.push(JSON.parse(chunk)); },
      end(chunk) { resolve({ status, writes, body: chunk && JSON.parse(chunk) }); },
    });
  });
  try {
    if (!server.listening) await once(server, 'listening');
    const input = { trip, local, position, message: 'Add coffee before the museum and move shopping.', history: [
      { speaker: 'traveller', text: 'An earlier question' },
    ] };
    const answer = await request('/api/chat', input);
    assert.equal(answer.status, 200);
    const events = answer.writes;
    assert.ok(events.some(event => event.status === 'running' && event.label.includes('Searching Google Maps')));
    assert.ok(events.some(event => event.status === 'done' && event.label.includes('Checking walk')));
    const result = events.at(-1).result;
    assert.equal(result.proposal.changes.length, 2);
    assert.equal(result.evidence.length, 3);
    assert.equal(routes, 3);
    assert.equal(geminiCount, 4);
    const verification = { ...input, proposal: result.proposal };
    const approved = await request('/api/chat/verify', verification);
    assert.equal(approved.body.status, 'verified');
    assert.equal(routes, 6);
    const stale = await request('/api/chat/verify', { ...verification, trip: { ...trip, revision: 5 } });
    assert.match(stale.body.message, /changed/);
    assert.equal(routes, 6);
    slow = true;
    const delayed = await request('/api/chat/verify', verification);
    assert.match(delayed.body.message, /no longer fit/);
    assert.equal(routes, 9);
    geminiCount = 0;
    slow = false;
    const lookup = await request('/api/chat', { ...input, message: 'How long is the walk?' });
    const lookupResult = lookup.writes.at(-1).result;
    assert.equal(lookupResult.proposal, undefined);
    assert.deepEqual(lookupResult.evidence.map(({ source, seconds }) => ({ source, seconds })), [
      { source: 'google-maps', seconds: 300 },
      { source: 'google-maps', seconds: 300 },
    ]);
  } finally {
    globalThis.fetch = savedFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
