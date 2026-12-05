import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { prepareChatPlan } from '../public/chat-plan.mjs';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const out = resolve(process.env.DETOUR_CAPTURE_DIR || 'detour-ui-redesign');
const shots = join(out, 'screenshots');
await mkdir(shots, { recursive: true });
const date = '2026-12-05';
const stop = (title, place, start, end, scheduling = 'flexible', booking = 'not-required') =>
  ({ title, place, start, end, scheduling, booking });
const activities = [
  stop('Lunch at Lau Pa Sat', '18 Raffles Quay', '12:45', '13:20'),
  stop('Browse Peninsula Shopping Centre', '3 Coleman Street', '14:15', '14:50'),
  stop('National Gallery timed entry', '1 St Andrew’s Road', '15:00', '16:00', 'fixed', 'confirmed'),
  stop('Singapore River walk', 'Clarke Quay', '17:35', '18:15'),
  stop('Dinner at Violet Oon', '2 Orchard Turn, ION Orchard', '19:00', '20:15', 'fixed', 'confirmed'),
];
const sample = { city: 'Singapore', date, timezone: 'Asia/Singapore', activities };
const ambiguous = { ...sample, activities: [activities[2], stop('Dinner near Chinatown', 'Chinatown', '', '', 'unknown', 'unknown')] };
const sampleText = [`Singapore · ${date} · Asia/Singapore`, ...activities.map(s =>
  `${s.start}–${s.end} ${s.title} · ${s.place}${s.booking === 'confirmed' ? ' · Fixed, booking confirmed' : ' · Flexible'}`)].join('\n');
await writeFile(join(out, 'sample-itinerary.txt'), sampleText + '\n');

let failure = '';
const checkedAt = date + 'T06:20:00.000Z';
const evidence = [
  ['to-commitment', 'Starting point to National Gallery timed entry', 960],
  ['after-commitment', 'National Gallery timed entry to Browse Peninsula Shopping Centre', 240],
  ['to-following-stop', 'Browse Peninsula Shopping Centre to Singapore River walk', 480],
].map(([id, label, seconds]) => ({ id, label, seconds, checkedAt, source: 'google-maps' }));
const routes = Object.fromEntries(Object.entries({ driving: 420, 'two-wheeler': 360, transit: 720, walking: 960, bicycling: 540 })
  .map(([mode, seconds]) => [mode, { seconds, checkedAt }]));
const place = { id: 'Fixture_Cafe_Nylon', name: 'Nylon Coffee Roasters', address: '4 Everton Park, Singapore' };
const place2 = { id: 'Fixture_Cafe_Punch', name: 'Punch', address: '32 North Canal Road, Singapore' };
const json = (res, data, code = 200) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
const mapsLabels = { current: 'Starting point', 'detour-coffee': 'Coffee at Punch' };
const chatEvidence = (body, proposal) => {
  const plan = prepareChatPlan(body.trip, body.local, proposal);
  if (plan.error) throw Error(plan.error);
  const labels = { ...mapsLabels, ...Object.fromEntries(body.trip.activities.map(x => [x.id, x.title])) };
  const name = id => labels[id.replace('activity:', '')];
  return plan.legs.map(leg => ({ ...leg, source: 'google-maps', checkedAt, seconds: 240, label: name(leg.from) + ' to ' + name(leg.to) }));
};

const staticFiles = new Map([['/', 'index.html'], ['/privacy', 'privacy.html'], ['/terms', 'terms.html']]);
const types = { html: 'text/html', css: 'text/css', mjs: 'text/javascript', jpg: 'image/jpeg', png: 'image/png', ttf: 'font/ttf' };
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/api/map-config') {
      await delay(1000);
      return json(res, { browserKey: null });
    }
    if (!path.startsWith('/api/')) {
      const allowed = /^\/[\w-]+\.(mjs|css|jpg|ttf)$/.test(path) || /^\/assets\/dt\/dt-(default|thinking|alert|happy)\.png$/.test(path);
      const file = staticFiles.get(path) ?? (allowed ? path.slice(1) : '');
      if (!file) return res.writeHead(404).end();
      return res.writeHead(200, { 'Content-Type': types[file.split('.').at(-1)] }).end(await readFile(join('public', file)));
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (path === '/api/import') {
      await delay(1100);
      if (body.text?.includes('unavailable import')) return json(res, { error: 'Gemini is temporarily unavailable. Try again or enter the itinerary manually.' }, 503);
      if (body.image && (!body.image.data || body.image.mimeType !== 'image/png')) throw Error('Invalid upload payload');
      return json(res, body.text?.includes('Dinner near Chinatown') ? ambiguous : sample);
    }
    if (path === '/api/routes') {
      await delay(550);
      if (failure === 'routes') return json(res, { error: 'Route times are unavailable. Open Google Maps for directions.' }, 503);
      const { bicycling, ...partial } = routes;
      if (failure === 'map' || failure === 'geometry') {
        return json(res, { routes: { ...routes, walking: { ...routes.walking,
          encodedPath: failure === 'map' ? '_p~iF~ps|U_ulLnnqC' : null } }, unavailable: [] });
      }
      return json(res, { routes: body.destination.includes?.('Coleman') ? partial : routes, unavailable: body.destination.includes?.('Coleman') ? ['bicycling'] : [] });
    }
    if (path === '/api/walking-route') return json(res, routes.walking);
    if (path === '/api/replan') {
      await delay(1400);
      if (failure === 'replan') return json(res, { status: 'unavailable', message: 'Detour couldn’t find a change that keeps the timed gallery entry within reach.', evidence });
      const move = body.trip.activities.find(s => s.title.includes('Peninsula'));
      return json(res, { status: 'proposal', evidence, proposal: { baseRevision: body.trip.revision, anchorId: body.anchorId, activityId: move.id,
        start: '16:15', end: '16:50', reason: 'Go straight to the gallery so you have time for the walk and a 10-minute arrival buffer.',
        tradeOff: 'Browse the shops after the gallery, before the river walk.' } });
    }
    if (path === '/api/replan/verify') {
      await delay(1100);
      if (failure === 'verify') return json(res, { status: 'unavailable', message: 'The latest walking times no longer fit this detour. Check again for an updated proposal.', evidence });
      return json(res, { status: 'verified', evidence });
    }
    if (path === '/api/chat/verify') {
      await delay(950);
      return json(res, { status: 'verified', evidence: chatEvidence(body, body.proposal) });
    }
    if (path === '/api/chat') {
      const { message, trip } = body;
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      const emit = event => res.write(JSON.stringify(event) + '\n');
      const progress = (id, label, status) => emit({ type: 'progress', id, label, status });
      if (message.includes('quiet spot')) {
        emit({ type: 'result', result: { message: 'How much time would you like to spend there? I can look near your next stop or further along the river.' } });
        return res.end();
      }
      progress('places', 'Searching Google Maps for cafés near the gallery', 'running');
      await delay(1000);
      if (message.includes('unavailable')) {
        progress('places', 'Searching Google Maps for cafés near the gallery', 'unavailable');
        emit({ type: 'error', message: 'Places lookup is temporarily unavailable. Ask Detour again to retry.' });
        return res.end();
      }
      progress('places', 'Searching Google Maps for cafés near the gallery', 'done');
      progress('walk', 'Checking walk from Punch to National Gallery', 'running');
      await delay(1150);
      progress('walk', 'Checking walk from Punch to National Gallery', 'done');
      if (message.includes('two cafés')) {
        emit({ type: 'result', result: { message: 'Punch is a café near the river and the gallery. Nylon Coffee Roasters is an option if you are heading toward Everton Park later.', sources: [place2, place] } });
        return res.end();
      }
      const move = trip.activities.find(s => s.title.includes('Peninsula'));
      const proposal = { baseRevision: trip.revision, tradeOff: 'Browse Peninsula after the gallery, with time left before the river walk.', changes: [
        { kind: 'add', id: 'detour-coffee', title: 'Coffee at Punch', placeId: place2.id, start: '13:45', end: '14:10', reason: 'Fit a coffee break into the gap after lunch.' },
        { kind: 'reschedule', id: move.id, start: '16:15', end: '16:50', reason: 'Keep the 15:00 gallery entry and its walking buffer.' },
      ] };
      emit({ type: 'result', result: { message: 'Coffee at Punch fits before your gallery booking if you move Peninsula shopping until after the gallery visit.',
        proposal, sources: [place2], evidence: chatEvidence(body, proposal) } });
      return res.end();
    }
    json(res, { error: 'Unknown fixture endpoint' }, 404);
  } catch (error) { console.error(error); if (!res.headersSent) json(res, { error: error.message }, 500); else res.end(); }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const profile = await mkdtemp(join(tmpdir(), 'detour-capture-'));
const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-background-networking', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'],
  { windowsHide: true, stdio: 'ignore' });
const poll = async (run, label, timeout = 7500) => {
  const end = Date.now() + timeout;
  let reason;
  while (Date.now() < end) {
    try { const value = await run(); if (value) return value; } catch (error) { reason = error; }
    await delay(45);
  }
  throw Error('Timed out: ' + label + (reason ? ' / ' + reason : ''));
};
const index = [];
let connection;
try {
  const port = (await poll(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8'), 'Chrome debugging port')).trim().split('\n')[0];
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  connection = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await once(connection, 'open');
  let sequence = 0;
  const pending = new Map();
  const errors = [];
  connection.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
    if (!pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(Error(JSON.stringify(message.error))); else resolve(message.result);
  });
  function cdp(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      connection.send(JSON.stringify({ id, method, params }));
    });
  }
  const evaluate = async expression => {
    const answer = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (answer.exceptionDetails) throw Error(answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text);
    return answer.result.value;
  };
  const selector = value => 'document.querySelector(' + JSON.stringify(value) + ')';
  const wait = expression => poll(() => evaluate(expression), expression);
  const visible = value => wait('!!' + selector(value));
  const contains = value => wait('document.body.innerText.includes(' + JSON.stringify(value) + ')');
  async function click(s) {
    await visible(s);
    await evaluate(selector(s) + '.click()');
  }
  async function fill(s, value) {
    await visible(s);
    await evaluate(`{ const input = ${selector(s)}; const details = input.closest('details'); if (details) details.open = true; input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event('input', { bubbles: true })); }`);
  }
  let scriptId;
  async function clock(time, denied = false) {
    if (scriptId) await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptId });
    const stamp = date + 'T' + time + ':00+08:00';
    const source = `
      (() => {
        const NativeDate = Date;
        window.captureTime = NativeDate.parse(${JSON.stringify(stamp)});
        window.Date = class extends NativeDate {
          constructor(...args) { super(...(args.length ? args : [window.captureTime])); }
          static now() { return window.captureTime; }
        };
        Object.defineProperty(navigator.geolocation, 'getCurrentPosition', { value: (success, fail) => setTimeout(() => {
          if (${denied}) fail({ code: 1 });
          else success({ coords: { latitude: 1.2843, longitude: 103.8514, accuracy: 12 }, timestamp: Date.now() });
        }, 30) });
      })();
    `;
    scriptId = (await cdp('Page.addScriptToEvaluateOnNewDocument', { source })).identifier;
  }
  async function goto(path = '/?demo=1', marker = '#app h1') {
    await cdp('Page.navigate', { url: origin + path });
    await wait(`location.href === ${JSON.stringify(origin + path)} && document.readyState === 'complete' && !!${selector(marker)}`);
  }
  async function reloadFor(time, expected, denied = false) {
    await clock(time, denied);
    await goto('/?demo=1&capture=' + Math.random().toString(36).slice(2));
    try {
      await contains(expected);
    } catch (error) {
      const browserState = await evaluate('({ visible: !document.hidden, body: document.body.innerText })');
      throw new Error(error.message + '\n' + JSON.stringify({ ...browserState, errors }), { cause: error });
    }
  }
  async function capture(name, scenario, expected) {
    if (expected) await contains(expected);
    await evaluate('window.scrollTo(0, 0); document.fonts.ready.then(() => true)');
    const viewport = await evaluate('({ w: innerWidth, h: innerHeight, page: document.documentElement.scrollWidth })');
    if (viewport.w !== 390 || viewport.h !== 844 || viewport.page !== 390) throw Error('Unexpected viewport ' + JSON.stringify(viewport));
    const { cssContentSize } = await cdp('Page.getLayoutMetrics');
    const height = Math.max(844, Math.ceil(cssContentSize.height));
    // Anchor fixed controls at the end of long pages so they don't cover a card in the PNG.
    if (height > 844) await evaluate(`(() => {
      const style = document.createElement('style');
      style.id = 'full-page-capture';
      style.textContent = '.planner { position: relative } #nav, #chat-form { position: absolute }';
      document.head.append(style);
    })()`);
    let data;
    try {
      ({ data } = await cdp('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: 390, height, scale: 1 } }));
    } finally {
      await evaluate("document.querySelector('#full-page-capture')?.remove()");
    }
    const buffer = Buffer.from(data, 'base64');
    if (buffer.readUInt32BE(16) !== 390 || buffer.readUInt32BE(20) !== height) throw Error('PNG geometry mismatch');
    const file = String(index.length + 1).padStart(2, '0') + '-' + name + '.png';
    await writeFile(join(shots, file), buffer);
    index.push({ file, scenario, height });
    console.log(file, height);
  }
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  await cdp('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Singapore' });

  // Generate the synthetic itinerary image in a separate document.
  await cdp('Page.navigate', { url: 'about:blank' });
  await delay(150);
  const mockImage = await evaluate(`(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 780; canvas.height = 1070;
    const c = canvas.getContext('2d');
    c.fillStyle = '#f8f6ef'; c.fillRect(0, 0, 780, 1070);
    c.fillStyle = '#182c2e'; c.font = 'bold 40px Arial'; c.fillText('A Saturday in Singapore', 46, 92);
    c.font = '23px Arial'; c.fillText('5 December 2026 · SGT · SAMPLE ITINERARY', 46, 145);
    ${JSON.stringify(activities)}.forEach((s, i) => {
      const y = 190 + i * 163;
      c.fillStyle = '#fff'; c.fillRect(46, y, 688, 144);
      c.fillStyle = '#254942'; c.font = '22px Arial'; c.fillText(s.start + '–' + s.end + (s.booking === 'confirmed' ? '  ·  Fixed, booking confirmed' : '  ·  Flexible'), 69, y + 36);
      c.fillStyle = '#182c2e'; c.font = 'bold 28px Arial'; c.fillText(s.title, 69, y + 78);
      c.font = '22px Arial'; c.fillText(s.place, 69, y + 116);
    });
    return canvas.toDataURL('image/png').split(',')[1];
  })()`);
  const upload = join(out, 'sample-itinerary-upload.png');
  await writeFile(upload, Buffer.from(mockImage, 'base64'));

  await clock('13:10');
  await goto();
  await capture('landing-import-default', 'Landing and default import form are the same view.', 'Import Itinerary');
  await click('#import-form [type=submit]');
  await capture('import-input-validation', 'Submitting without text or image triggers inline validation.', 'Choose either pasted text or a screenshot.');
  await fill('[name=text]', 'Simulate unavailable import');
  await click('#import-form [type=submit]');
  await capture('import-provider-error', 'Provider error with retry and manual entry available.', 'Gemini is temporarily unavailable');
  await click('[data-action=manual]');
  await capture('manual-entry-empty', 'Blank manual itinerary form.', 'New stop');
  await click('[data-action=add]');
  await capture('manual-entry-add-stop', 'A second empty stop is added in the editor.');
  await click('[data-action=cancel]');
  await fill('[name=text]', 'Singapore · 2026-12-05\n15:00–16:00 National Gallery, booked\nDinner near Chinatown (time undecided)');
  await click('#import-form [type=submit]');
  await capture('review-unconfirmed-fields', 'Review exposes unknown schedule, booking and missing times. This is the implemented clarification surface.', 'Dinner near Chinatown');
  await click('[data-action=cancel]');
  await click('.import-option:nth-child(2) summary');
  const { root: { nodeId } } = await cdp('DOM.getDocument');
  const fileInput = await cdp('DOM.querySelector', { nodeId, selector: '[name=image]' });
  await cdp('DOM.setFileInputFiles', { nodeId: fileInput.nodeId, files: [upload] });
  await capture('screenshot-selected', 'PNG selected through the native file input.');
  await click('#import-form [type=submit]');
  await capture('screenshot-import-loading', 'Image import in flight.', 'Reading your itinerary');
  await capture('screenshot-import-review', 'Extracted review after uploading the synthetic itinerary PNG.', 'Review Itinerary');
  await click('[data-action=cancel]');
  await fill('[name=text]', sampleText);
  await capture('text-itinerary-filled', 'Realistic sample text entered into the import form.');
  await click('#import-form [type=submit]');
  await capture('text-import-loading', 'Pasted itinerary import in flight.', 'Reading your itinerary');
  await capture('text-import-review', 'All five structured stops in the review form.', 'Review Itinerary');
  await click('#editor [type=submit]');
  await capture('today-route-loading', 'Trip confirmed and route comparison in flight.', 'Checking all route times');
  await capture('today-default-walking', 'In-progress activity, next stop, walking departure buffer, fixed commitments and later stops.', 'Leave by');
  await click('[data-mode=transit]');
  await capture('today-transit-selected', 'Transit selected with mode-specific guidance.', 'Confirm departure times in Google Maps');
  await click('[data-mode=bicycling]');
  await capture('today-mode-unavailable', 'Selected Bike tab has an unavailable estimate and retains the Maps handoff.', 'Unavailable');
  await click('[data-view=plans]');
  await capture('plans-activity-cards', 'Full itinerary and inline activity details, times and booking/scheduling tags.', 'Confirmed');
  await click('[data-edit-stop]:nth-child(3)');
  await capture('edit-activity', 'Trip and activity editor opened from Plans.', 'Edit Activity');
  await click('[data-action=cancel]');
  await click('[data-action=edit]');
  await fill('.activity-editor:nth-of-type(1) [name=end]', '12:30');
  await click('#editor [type=submit]');
  await capture('edit-invalid-time', 'Inline schedule-validation error for an end time before the start.', 'Choose a later end time');
  await fill('.activity-editor:nth-of-type(1) [name=end]', '13:20');
  await evaluate("document.querySelector('.activity-editor:nth-of-type(1) [name=done]').click()");
  await click('#editor [type=submit]');
  await capture('plans-completed-stop', 'Plans after saving an edit. Lunch is marked Completed.', 'Completed');
  await click('[data-action=replace]');
  await capture('replace-existing-itinerary', 'Import form reached from Plans with existing itinerary navigation.', 'Import Itinerary');

  await reloadFor('14:20', 'Checking all route times');
  await capture('proactive-risk-research', 'Delay warning and automatic Gemini/Maps research in flight.', 'Detour is checking walking routes');
  await click('[data-action=show-replan]');
  await click('.evidence summary');
  await capture('proactive-before-after-proposal', 'Ready proposal with before/after schedule, trade-off, protected commitments and route evidence.', 'Apply Changes');
  await click('[data-action=approve]');
  await capture('proactive-approval-verifying', 'Approval is checking route feasibility again.', 'Rechecking walking times before updating Plans');
  await capture('proactive-approved-today', 'Today after the approved change, with Undo and confirmation.', 'Schedule change applied.');
  await click('[data-view=plans]');
  await capture('proactive-approved-plans', 'Plans after approval. Shopping moves to 16:15 and the gallery stays at 15:00.', '16:15 – 16:50');
  await click('[data-action=undo]');
  await capture('proactive-undone-plans', 'Undo restores the original Plans schedule and removes the undo control.', 'Previous schedule restored.');
  await evaluate("sessionStorage.removeItem('detour-dismissed-risk')");
  await reloadFor('14:20', 'Detour is checking walking routes');
  await click('[data-action=show-replan]');
  await click('[data-action=dismiss]');
  await capture('proactive-dismissed', 'Dismissing clears the alert and leaves the schedule as originally planned.', 'Detour alert dismissed.');

  await evaluate("sessionStorage.removeItem('detour-dismissed-risk')");
  failure = 'replan';
  await reloadFor('14:20', 'Detour is checking walking routes');
  await capture('proactive-no-feasible-change', 'Research returns no feasible change with evidence and a retry action.', 'Check again');
  failure = 'verify';
  await click('[data-action=retry-replan]');
  await click('[data-action=show-replan]');
  await click('[data-action=approve]');
  await capture('proactive-approval-rejected', 'Updated route evidence blocks approval and asks the traveller to check again.', 'latest walking times');
  failure = '';
  await reloadFor('14:40', 'buffered departure time has passed');
  await capture('proactive-departure-overdue', 'Late alert after the buffered departure deadline.', 'buffered departure time has passed');
  await reloadFor('13:10', 'Location permission denied.', true);
  await capture('today-location-denied', 'Browser denies location. The route card retains the Maps link.', 'Location permission denied.');
  failure = 'routes';
  await reloadFor('13:10', 'Route times are unavailable');
  await capture('today-route-error', 'Routes endpoint unavailable with a directions fallback.');
  failure = '';
  await reloadFor('21:00', 'No upcoming timed stop is known.');
  await capture('today-empty-no-upcoming', 'Same-day empty state after the last timed activity.', 'No upcoming timed stop is known.');
  await reloadFor('13:10', 'Browse Peninsula Shopping Centre', true);
  await click('[data-view=chat]');
  await capture('chat-empty', 'Default Detour AI conversation with no messages and location unavailable.', 'Trip context');
  await click('.chat-context > summary');
  await click('.chat-preferences > summary');
  await fill('#chat-preferences textarea', 'Quiet cafés, short walks and time to browse local shops.');
  await capture('chat-trip-preferences', 'Expanded trip-scoped preferences editor with sample preferences.', 'Save preferences');
  await click('#chat-preferences [type=submit]');
  await reloadFor('13:10', 'Leave by');
  await click('[data-view=chat]');
  const ask = async message => {
    await fill('#chat-form textarea', message);
    await click('#chat-form [type=submit]');
  };
  await ask('Can you add coffee before the gallery and move the Peninsula shopping stop until after it?');
  await capture('chat-place-search-in-progress', 'Streaming AI tool status while place search runs.', 'Searching Google Maps for cafés near the gallery');
  await capture('chat-walking-tool-in-progress', 'Streaming AI tool status while a walking leg runs.', 'Checking walk from Punch to National Gallery');
  await capture('chat-proposal', 'Chat reply and a combined add/move proposal with an inline time comparison.', 'Apply to my plan');
  await click('.chat-evidence summary');
  await capture('chat-proposal-evidence-expanded', 'Expanded place sources and walking evidence for the chat proposal.', 'Places and walking evidence');
  await click('[data-chat-action=dismiss]');
  await capture('chat-proposal-dismissed', 'Dismissed proposal remains in chat history.', 'Proposal dismissed.');
  await reloadFor('13:10', 'Leave by');
  await click('[data-view=chat]');
  await ask('Can you add coffee before the gallery and move the Peninsula shopping stop until after it?');
  await contains('Apply to my plan');
  await click('[data-chat-action=accept]');
  await capture('chat-approval-verifying', 'Chat acceptance is rechecking walking times.', 'Rechecking walking times');
  await capture('chat-proposal-approved', 'Accepted proposal stays in chat history with the applied status.', 'Changes applied to Today and Plans.');
  await click('[data-view=plans]');
  await capture('chat-approved-plans', 'Plans after chat approval show the added coffee, rescheduled shopping and Undo.', 'Coffee at Punch');
  await click('[data-action=undo]');
  await capture('chat-undone-plans', 'Plans after undoing a chat change.', 'Previous schedule restored.');

  await reloadFor('13:10', 'Leave by');
  await click('[data-view=chat]');
  await ask('Suggest two cafés for today, with one close to the gallery.');
  await contains('Everton Park later');
  await click('.chat-evidence summary');
  await capture('chat-place-recommendations', 'Two place recommendations with expanded source links and addresses.', 'Nylon Coffee Roasters');
  await reloadFor('13:10', 'Leave by');
  await click('[data-view=chat]');
  await ask('Can you suggest a quiet spot to sit before the gallery?');
  await capture('chat-follow-up-question', 'Conversational clarification asking how much time is available.', 'How much time would you like');
  await reloadFor('13:10', 'Leave by');
  await click('[data-view=chat]');
  await ask('Look for cafés even if the place provider is unavailable.');
  await capture('chat-tool-error', 'Unavailable Places tool step and chat error response.', 'Places lookup is temporarily unavailable');
  await reloadFor('14:20', 'Detour is checking walking routes');
  await click('[data-view=chat]');
  await capture('chat-proactive-alert-link', 'Active Today warning is linked from the Detour AI context card.', 'Review on Today');
  await goto('/privacy', 'h1');
  await capture('privacy-policy', 'Footer-linked privacy policy.');
  await goto('/terms', 'h1');
  await capture('terms-of-use', 'Footer-linked terms of use.');
  await evaluate("sessionStorage.removeItem('detour-trip-v1'); sessionStorage.removeItem('detour-dismissed-risk')");
  await clock('13:10');
  await goto();
  await fill('[name=text]', sampleText);
  await click('#import-form [type=submit]');
  await contains('Review Itinerary');
  await click('#editor [type=submit]');
  await contains('Leave by');
  await click('[data-mode=driving]');
  await capture('today-drive-selected', 'Drive selected with its own estimate and departure deadline.', 'Leave by');
  await click('[data-mode=two-wheeler]');
  await capture('today-motorbike-selected', 'Motorbike selected with its own estimate and departure deadline.', 'Leave by');
  await reloadFor('14:20', 'Leave by');
  await click('[data-mode=bicycling]');
  await capture('today-bike-selected', 'Bike selected when an estimate is available.', 'Leave by');
  failure = 'map';
  await reloadFor('13:10', 'Loading Google Maps…');
  await capture('map-preview-loading', 'Route geometry is present and the embedded map preview is initializing.', 'Loading Google Maps…');
  await capture('map-preview-configuration-error', 'Map preview reports missing configuration. The directions handoff is still available.', 'Map preview is not configured.');
  failure = 'geometry';
  await reloadFor('13:10', 'Map preview unavailable');
  await click('.route-fallback summary');
  await capture('map-preview-no-path', 'Route time is shown when the provider returns no drawable geometry.', 'Google returned a travel time without a map path');
  failure = '';
  await reloadFor('13:10', 'Leave by');
  await click('[data-view=chat]');
  await fill('#chat-form textarea', 'Can you add coffee before the gallery and move the Peninsula shopping stop until after it?');
  await click('#chat-form [type=submit]');
  await contains('Apply to my plan');
  await click('[data-view=plans]');
  await click('[data-action=edit]');
  await fill('.activity-editor:nth-of-type(1) [name=place]', '18 Raffles Quay, Singapore');
  await click('#editor [type=submit]');
  await click('[data-view=chat]');
  await capture('chat-proposal-stale', 'An itinerary edit invalidates the pending chat proposal and removes acceptance.', 'Plans changed. Ask Detour for an updated proposal.');
  await click('[data-view=plans]');
  await click('[data-action=edit]');
  await fill('.activity-editor:nth-of-type(2) [name=scheduling]', 'unknown');
  await click('#editor [type=submit]');
  await reloadFor('14:20', 'Detour needs a flexible stop');
  await capture('proactive-risk-needs-confirmation', 'An unconfirmed stop triggers a warning, a prompt to check Plans, and Today’s unconfirmed-scheduling notice.', 'Detour needs a flexible stop');
  await click('[data-view=plans]');
  await click('[data-action=edit]');
  await fill('[name=date]', '2026-12-06');
  await click('#editor [type=submit]');
  await click('[data-view=today]');
  await capture('today-upcoming-trip-preview', 'Today previews an itinerary dated tomorrow.', 'Previewing your upcoming trip day.');
  await click('[data-view=plans]');
  await click('[data-action=edit]');
  await fill('[name=date]', '2026-12-04');
  await click('#editor [type=submit]');
  await click('[data-view=today]');
  await capture('today-trip-day-passed', 'Today after the itinerary date has passed.', 'This trip day has passed.');
  if (errors.length) throw Error(JSON.stringify(errors));
  if (index.length !== 61) throw Error('Expected 61 mobile captures');
} finally {
  await writeFile(join(out, 'capture-index.json'), JSON.stringify(index, null, 2) + '\n');
  connection?.close();
  chrome.kill();
  server.closeAllConnections();
  server.close();
}
