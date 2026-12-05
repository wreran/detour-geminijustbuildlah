export const POLL_MS = 15_000;

export function distanceMetres(a, b) {
  const radians = degrees => degrees * Math.PI / 180;
  const lat = radians(b.latitude - a.latitude);
  const lng = radians(b.longitude - a.longitude);
  const h = Math.sin(lat / 2) ** 2 + Math.cos(radians(a.latitude))
    * Math.cos(radians(b.latitude)) * Math.sin(lng / 2) ** 2;
  return 6_371_000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

// Charge attempts (including failures) so repeated GPS fixes cannot hammer Maps.
export function createRouteGate(now = () => performance.now()) {
  let last;
  return {
    invalidate() { if (last) last.ok = false; },
    claim(key, point) {
      const time = now();
      if (last && (time - last.time < 60_000 || (last.ok && key === last.key
        && distanceMetres(last.point, point) < 100 && time - last.time < 300_000))) return null;
      const attempt = { key, point, time, ok: false };
      last = attempt;
      return () => { attempt.ok = true; };
    },
  };
}

// getCurrentPosition cannot be cancelled; generations discard callbacks after
// pause, backgrounding or teardown, including callbacks from an earlier run.
export function createLocationMonitor({ onState, onPosition,
  geolocation = globalThis.navigator?.geolocation,
  doc = globalThis.document, page = globalThis.window,
  timers = globalThis } = {}) {
  let enabled = false;
  let pageShown = true;
  let disposed = false;
  let interval;
  let generation = 0;
  let pending = false;
  const active = () => enabled && pageShown && !doc.hidden && !disposed;
  function poll() {
    if (!active() || pending) return;
    pending = true;
    const token = generation;
    const finish = callback => value => {
      if (token !== generation || !active()) return;
      pending = false;
      callback(value);
    };
    const fail = finish(error => {
      if (error.code === 1) {
        enabled = false;
        suspend();
        onState('denied');
      } else onState(error.code === 3 ? 'timeout' : 'unavailable');
    });
    try {
      geolocation.getCurrentPosition(finish(position => {
        const { latitude, longitude, accuracy } = position.coords;
        if (!Number.isFinite(latitude) || Math.abs(latitude) > 90
          || !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
          onState('unavailable');
          return;
        }
        onState('ready');
        onPosition({ latitude, longitude, accuracy, timestamp: position.timestamp });
      }), fail, { enableHighAccuracy: true, maximumAge: 0, timeout: 10_000 });
    } catch { fail({ code: 2 }); }
  }
  function suspend() {
    timers.clearInterval(interval);
    interval = undefined;
    generation++;
    pending = false;
  }
  function sync() {
    suspend();
    if (!enabled || disposed) return;
    if (!active()) { onState('background'); return; }
    onState('locating');
    interval = timers.setInterval(poll, POLL_MS);
    poll();
  }
  const hide = () => { pageShown = false; sync(); };
  const show = () => {
    // The first pageshow can follow start() while a route request is in flight.
    if (pageShown) return;
    pageShown = true;
    sync();
  };
  doc.addEventListener('visibilitychange', sync);
  page.addEventListener('pagehide', hide);
  page.addEventListener('pageshow', show);
  return {
    start() {
      if (disposed || enabled) return;
      if (!geolocation) { onState('unsupported'); return; }
      enabled = true;
      sync();
    },
    stop() { enabled = false; suspend(); onState('paused'); },
    dispose() {
      disposed = true;
      enabled = false;
      suspend();
      doc.removeEventListener('visibilitychange', sync);
      page.removeEventListener('pagehide', hide);
      page.removeEventListener('pageshow', show);
    },
  };
}
