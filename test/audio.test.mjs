import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';

const local = { date: '2026-12-05', time: '13:10' };
const trip = {
  city: 'Singapore', timezone: 'Asia/Singapore', date: local.date, revision: 4,
  preferences: 'Prefer quiet coffee shops',
  activities: [
    { id: 'museum', title: 'Museum', place: 'National Gallery Singapore', start: '14:00', end: '15:00',
      scheduling: 'fixed', booking: 'confirmed', done: false },
    { id: 'shop', title: 'Shopping', place: 'Shopping centre', start: '15:30', end: '16:00',
      scheduling: 'flexible', booking: 'unknown', done: false },
  ],
};
const position = { latitude: 1.2843, longitude: 103.8514 };
const cafeId = 'Fixture_Voice_Cafe';
const sampleAudio = Buffer.from('fixture-audio-bytes').toString('base64');

test('Talk to DT handles spoken requests, foreign-language announcements, unclear audio, and Gemini TTS', async () => {
  Object.assign(process.env, {
    PORT: '0', GEMINI_API_KEY: 'fixture', GOOGLE_CLOUD_PROJECT: 'fixture',
    GOOGLE_CLOUD_ACCESS_TOKEN: 'fixture-oauth',
  });
  const savedFetch = globalThis.fetch;
  let scenario = 'request';
  let step = 0;
  let placesCalls = 0;
  let routesCalls = 0;
  let ttsCalls = 0;
  let ttsMime = 'audio/wav';
  const model = parts => Response.json({ candidates: [{ content: { role: 'model', parts } }] });

  globalThis.fetch = async (url, options) => {
    const input = JSON.parse(options.body);
    if (url.startsWith('https://generativelanguage.googleapis.com/v1beta/interactions')) {
      ttsCalls++;
      assert.equal(options.headers['x-goog-api-key'], 'fixture');
      assert.equal(input.model, 'gemini-3.8-flash-lite-tts');
      assert.equal(input.response_format.type, 'audio');
      assert.equal(input.generation_config.speech_config[0].voice, 'Achird');
      assert.equal(input.input[0].content[0].annotations[0].type, 'speech_metadata');
      const rawBytes = ttsMime === 'audio/wav'
        ? Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ')
        : Buffer.alloc(16, 1);
      return Response.json({
        steps: [{
          type: 'model_output',
          content: [{ type: 'audio', mime_type: ttsMime, data: rawBytes.toString('base64') }],
        }],
      });
    }
    if (url.startsWith('https://places.googleapis.com')) {
      placesCalls++;
      return Response.json({ places: [{ id: cafeId, displayName: { text: 'Quiet Corner Cafe' }, formattedAddress: 'Singapore' }] });
    }
    if (url.startsWith('https://routes.googleapis.com')) {
      routesCalls++;
      return Response.json({ routes: [{ duration: '300s' }] });
    }
    // Gemini generateContent calls
    const firstParts = input.contents[0].parts;
    if (firstParts.some(part => part.inlineData)) {
      const audioPart = firstParts.find(part => part.inlineData);
      if (scenario === 'request') {
        assert.equal(audioPart.inlineData.mimeType, 'audio/webm');
        return model([{ text: JSON.stringify({
          kind: 'request', language: 'English',
          transcript: 'Can we grab a quiet coffee before the museum?',
          summary: 'Traveller wants a quiet coffee stop before the 14:00 Museum.',
          intentForPlanner: 'Add a quiet coffee stop before the 14:00 Museum.',
        }) }]);
      }
      if (scenario === 'announcement') {
        assert.equal(audioPart.inlineData.mimeType, 'audio/mpeg');
        return model([{ text: JSON.stringify({
          kind: 'announcement', language: 'Japanese',
          transcript: 'ただいま電車が20分遅れております。',
          translation: 'Trains are currently delayed by 20 minutes.',
          summary: 'A Japanese transit announcement reports a 20-minute train delay.',
          intentForPlanner: 'The traveller heard a 20-minute train delay announcement. Check how this affects their afternoon plan and suggest a flexible adjustment if needed.',
        }) }]);
      }
      return model([{ text: JSON.stringify({
        kind: 'unclear', language: 'Unknown', transcript: '',
        summary: 'Background noise only; speech could not be understood.',
        intentForPlanner: '',
        clarificationQuestion: 'I could not hear that clearly. Could you speak again or move closer to the speaker?',
      }) }]);
    }

    // Replanner calls from chat-agent ask()
    step++;
    if (scenario === 'request') {
      if (step === 1) {
        return model([{ functionCall: { id: 'p1', name: 'searchPlaces', args: { query: 'quiet cafe' } } }]);
      }
      if (step === 2) {
        return model([
          { functionCall: { id: 'r1', name: 'calculateWalkingRoute', args: { from: 'current', to: 'place:' + cafeId } } },
          { functionCall: { id: 'r2', name: 'calculateWalkingRoute', args: { from: 'place:' + cafeId, to: 'activity:museum' } } },
        ]);
      }
      if (step === 3) return model([{ text: 'Ready to propose.' }]);
      return model([{ text: JSON.stringify({
        message: 'I found Quiet Corner Cafe nearby and it fits before your museum entry.',
        tradeOff: 'Leaves 5 minutes of spare time before walking to the museum.',
        changes: [{
          kind: 'add', placeId: cafeId, title: 'Coffee break',
          start: '13:25', end: '13:45', reason: 'Fits before the 14:00 fixed museum booking.',
        }],
      }) }]);
    }
    // Announcement scenario: no tool calls needed, returns grounded advice
    if (step === 1) return model([{ text: 'Ready to advise.' }]);
    return model([{ text: JSON.stringify({
      message: 'Thanks for sharing that Japanese train delay announcement. Your 14:00 museum is still reachable on foot, and we can push shopping later if needed.',
      changes: [],
    }) }]);
  };

  const { server } = await import('../server.mjs');
  const postJson = (url, body) => new Promise(resolve => {
    const data = Buffer.from(JSON.stringify(body));
    const req = Object.assign(Readable.from([data]), {
      url, method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(data.length) },
    });
    const writes = [];
    let status;
    server.emit('request', req, {
      writeHead(code) { status = code; },
      write(chunk) { writes.push(JSON.parse(chunk)); },
      end(chunk) { resolve({ status, writes, body: chunk && JSON.parse(chunk) }); },
    });
  });

  try {
    if (!server.listening) await once(server, 'listening');

    // 1. Spoken traveller request -> Places + Routes + validated proposal
    scenario = 'request';
    step = 0;
    const reqRes = await postJson('/api/chat/audio', {
      trip, local, position,
      audio: { mimeType: 'audio/webm;codecs=opus', data: sampleAudio },
    });
    assert.equal(reqRes.status, 200);
    assert.ok(reqRes.writes.some(e => e.type === 'progress' && e.label.includes('Listening to audio') && e.status === 'done'));
    assert.ok(reqRes.writes.some(e => e.type === 'audio' && e.audio.kind === 'request' && e.audio.language === 'English'));
    const reqResult = reqRes.writes.at(-1).result;
    assert.equal(reqResult.audio.transcript, 'Can we grab a quiet coffee before the museum?');
    assert.equal(reqResult.proposal.changes.length, 1);
    assert.equal(reqResult.proposal.changes[0].placeId, cafeId);
    assert.equal(placesCalls, 1);
    assert.ok(routesCalls >= 2);

    // 2. Foreign-language real-world announcement -> translated & passed to planner
    scenario = 'announcement';
    step = 0;
    const annRes = await postJson('/api/chat/audio', {
      trip, local, position,
      audio: { mimeType: 'audio/mpeg', data: sampleAudio },
    });
    assert.equal(annRes.status, 200);
    const annResult = annRes.writes.at(-1).result;
    assert.equal(annResult.audio.kind, 'announcement');
    assert.equal(annResult.audio.language, 'Japanese');
    assert.match(annResult.audio.translation, /delayed by 20 minutes/);
    assert.match(annResult.message, /Japanese train delay/);

    // 3. Unclear recording -> asks for clarification without calling Places/Routes
    scenario = 'unclear';
    const prevPlaces = placesCalls;
    const prevRoutes = routesCalls;
    const unclearRes = await postJson('/api/chat/audio', {
      trip, local, position,
      audio: { mimeType: 'audio/wav', data: sampleAudio },
    });
    assert.equal(unclearRes.status, 200);
    const unclearResult = unclearRes.writes.at(-1).result;
    assert.equal(unclearResult.audio.kind, 'unclear');
    assert.equal(unclearResult.proposal, undefined);
    assert.match(unclearResult.message, /could not hear/i);
    assert.equal(placesCalls, prevPlaces);
    assert.equal(routesCalls, prevRoutes);

    // 4. Unsupported audio MIME type -> 400 error event
    const badAudio = await postJson('/api/chat/audio', {
      trip, local, position,
      audio: { mimeType: 'text/plain', data: sampleAudio },
    });
    assert.equal(badAudio.writes.at(-1).type, 'error');

    // 5. Gemini TTS returns WAV audio and wraps raw L16 PCM into WAV
    ttsMime = 'audio/wav';
    const ttsWav = await postJson('/api/tts', { text: 'All set! Quiet Corner Cafe fits before your museum.' });
    assert.equal(ttsWav.status, 200);
    assert.equal(ttsWav.body.mimeType, 'audio/wav');
    assert.equal(ttsWav.body.voice, 'Achird');
    assert.equal(ttsCalls, 1);

    ttsMime = 'audio/L16;codec=pcm;rate=24000';
    const ttsPcm = await postJson('/api/tts', { text: 'Testing raw PCM wrapping.' });
    assert.equal(ttsPcm.status, 200);
    assert.equal(ttsPcm.body.mimeType, 'audio/wav');
    const wavHeader = Buffer.from(ttsPcm.body.data, 'base64').subarray(0, 4).toString('ascii');
    assert.equal(wavHeader, 'RIFF');

    const emptyTts = await postJson('/api/tts', { text: '   ' });
    assert.equal(emptyTts.status, 400);
  } finally {
    globalThis.fetch = savedFetch;
    await new Promise(resolve => server.close(resolve));
  }
});
