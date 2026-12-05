import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocationMonitor, createRouteGate, POLL_MS } from '../public/location.mjs';

function fixture() {
  const doc = new EventTarget();
  doc.hidden = false;
  const page = new EventTarget();
  const intervals = new Map();
  const requests = [];
  const states = [];
  const points = [];
  let id = 0;
  const monitor = createLocationMonitor({
    doc, page,
    timers: { setInterval(fn, delay) { assert.equal(delay, POLL_MS); intervals.set(++id, fn); return id; },
      clearInterval(key) { intervals.delete(key); } },
    geolocation: { getCurrentPosition(ok, fail, options) { requests.push({ ok, fail, options }); } },
    onState: state => states.push(state), onPosition: point => points.push(point),
  });
  const fix = (index, latitude = 1.3) => requests[index].ok({
    coords: { latitude, longitude: 103.8, accuracy: 10 }, timestamp: 123,
  });
  const tick = () => [...intervals.values()].forEach(fn => fn());
  const hide = hidden => { doc.hidden = hidden; doc.dispatchEvent(new Event('visibilitychange')); };
  return { monitor, requests, states, points, intervals, doc, page, fix, tick, hide };
}

test('immediate fix then 15-second polling, no overlap, accepts coordinate changes', () => {
  const f = fixture();
  f.monitor.start();
  f.monitor.start();
  assert.equal(f.intervals.size, 1);
  f.tick();
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.requests[0].options, { enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 });
  f.fix(0);
  f.page.dispatchEvent(new Event('pageshow'));
  assert.deepEqual(f.states, ['locating', 'ready']);
  assert.equal(f.requests.length, 1);
  f.tick();
  f.fix(1, 1.4);
  assert.deepEqual(f.points.map(p => p.latitude), [1.3, 1.4]);
});

test('background/pause invalidate callbacks; resume gets a fresh fix; disposal removes listeners', () => {
  const f = fixture();
  f.monitor.start();
  f.hide(true);
  f.fix(0);
  assert.equal(f.points.length, 0);
  assert.equal(f.intervals.size, 0);
  f.hide(false);
  assert.equal(f.requests.length, 2);
  f.monitor.stop();
  f.fix(1);
  f.tick();
  assert.equal(f.points.length, 0);
  f.monitor.start();
  f.page.dispatchEvent(new Event('pagehide'));
  assert.equal(f.intervals.size, 0);
  f.page.dispatchEvent(new Event('pageshow'));
  assert.equal(f.requests.length, 4);
  f.monitor.dispose();
  f.fix(3);
  f.hide(true);
  f.hide(false);
  f.page.dispatchEvent(new Event('pageshow'));
  f.monitor.start();
  assert.equal(f.requests.length, 4);
  assert.equal(f.intervals.size, 0);
});

test('timeout/unavailable retry; denial stops until explicit retry', () => {
  const f = fixture();
  f.monitor.start();
  f.requests[0].fail({ code: 3 });
  assert.equal(f.states.at(-1), 'timeout');
  f.tick();
  f.requests[1].fail({ code: 2 });
  assert.equal(f.states.at(-1), 'unavailable');
  f.tick();
  f.requests[2].fail({ code: 1 });
  assert.equal(f.states.at(-1), 'denied');
  f.tick();
  assert.equal(f.requests.length, 3);
  f.monitor.start();
  assert.equal(f.requests.length, 4);
  f.fix(3);
  assert.equal(f.states.at(-1), 'ready');
});

test('invalid and unsupported locations disclose unavailable state', () => {
  const f = fixture();
  f.monitor.start();
  f.fix(0, NaN);
  assert.equal(f.states.at(-1), 'unavailable');
  assert.equal(f.points.length, 0);
  const states = [];
  const monitor = createLocationMonitor({ geolocation: null, doc: f.doc, page: f.page,
    onState: state => states.push(state), onPosition() {} });
  monitor.start();
  assert.deepEqual(states, ['unsupported']);
  monitor.dispose();
});

test('route throttle charges failures, deduplicates jitter, refreshes after movement/time/destination changes', () => {
  let time = 0;
  const gate = createRouteGate(() => time);
  const point = { latitude: 1.3, longitude: 103.8 };
  const moved = { ...point, latitude: 1.31 };
  assert.equal(typeof gate.claim('a', point), 'function');
  time = 15_000;
  assert.equal(gate.claim('a', moved), null);
  assert.equal(gate.claim('b', moved), null);
  time = 60_000;
  gate.claim('a', point)();
  time = 120_000;
  assert.equal(gate.claim('a', { ...point, latitude: 1.30001 }), null);
  gate.claim('a', moved)();
  time = 180_000;
  gate.claim('b', moved)();
  time = 479_999;
  assert.equal(gate.claim('b', moved), null);
  time = 480_000;
  gate.claim('b', moved)();
  gate.invalidate();
  time = 495_000;
  assert.equal(gate.claim('b', moved), null);
  time = 540_000;
  assert.equal(typeof gate.claim('b', moved), 'function');
});
