import { activityFromImport, bookingOptions, chronological, clock, leaveBy, replaceTripDay, scheduleConflicts,
  schedulingOptions, stopWaypoint, todayActivities, travelModes, tripDates, tripDay, validDate, validPhotoName, validTimezone } from './trip.mjs';
import { createLocationMonitor, createRouteGate, distanceMetres } from './location.mjs';
import { mountPlanMap, mountRouteMap, selectMapStop } from './route-map.mjs';
import { detectRisk, replanContext, validateProposal } from './replan.mjs';
import { createChat } from './chat.mjs';
import { createDTMascot, DT_STATES } from './dt-mascot.mjs';
import { companionSlot, icon, pageHeading, placeArt } from './ui.mjs';
import { mountPlaceAutocomplete, selectedPlace } from './place-autocomplete.mjs';
import { createDocuments } from './documents.mjs';

const app = document.querySelector('#app');
const nav = document.querySelector('#nav');
for (const button of nav.querySelectorAll('button')) button.insertAdjacentHTML('afterbegin', icon(button.dataset.view));
const status = document.querySelector('#status');
const storageKey = 'detour-trip-v1';
const dismissalKey = 'detour-dismissed-risk';
const params = new URLSearchParams(location.search);
const demo = params.get('demo') === '1';
const dtPreview = params.get('dt-preview') === '1';
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const blank = () => ({ ...activityFromImport(), id: crypto.randomUUID(), done: false });
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
let trip;
try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey));
  if (saved && Array.isArray(saved.activities) && validDate(saved.date) && validTimezone(saved.timezone)) {
    trip = { ...saved, dates: tripDates(saved), activities: saved.activities.map(stop => ({ ...stop, date: stop.date || saved.date })) };
  }
} catch { /* A fresh trip can still be created. */ }

let view = trip ? 'today' : 'import';
let selectedDate = trip && defaultPlansDate();
let chatDate;
let plansMode = 'list';
let selectedMapStop;
let dateScroll = 0;
let planEvidence;
let todayEvidence;
let openTodayMapId;
const todayStopPoints = new Map();
const itineraryEvidence = new Map();
const placePhotos = new Map();
const pendingPlacePhotos = new Set();
let draft;
let unmountPlaceAutocomplete;
let openStopId;
let singleStopEdit;
let revision = trip?.revision || 0;
const routes = new Map();
let routeBatch;
let scheduleRouteAttempt;
let routeSelection;
let busy = false;
let importNeedsAttention = false;
let routeBusy = false;
let locationState = 'off';
let currentPosition;
let routeController;
let routeRequestFromStop;
let routeFeedback = '';
let renderedToday;
let anchorRoute;
let anchorController;
let anchorFeedback = '';
let research;
let shownProposalKey;
let undo;
let dismissed;
let companion;
let alertedRiskKey;
let alertTimer;
const documents = createDocuments({
  getTrip: () => trip, getDate: () => selectedDate, post, escape, demo,
  refresh() { if (view === 'documents') render(); },
});
try { dismissed = sessionStorage.getItem(dismissalKey); } catch { /* Dismissal still works in memory. */ }
const chat = createChat({
  getTrip: date => tripDay(trip, date || chatDate || clock(trip.timezone).date),
  getPosition: () => currentPosition, escape, post, demo,
  openPlans(date) { selectDate(date); show('plans'); },
  onActivityChange: syncCompanion,
  getRisk(local) {
    const risk = currentRisk(local);
    return risk && dismissed !== risk.key ? risk : null;
  },
  retryLocation() { locationMonitor.start(); },
  apply(activities, baseRevision, date) {
    if (revision !== baseRevision || !['today', 'plans', 'chat'].includes(view)) return false;
    undo = { trip };
    saveTrip(replaceTripDay(trip, date, activities));
    if (view !== 'chat') render();
    companion?.setState('happy');
    announce('Changes applied to Today and Plans.');
    return true;
  },
});
const routeGate = createRouteGate();
const locationMessages = {
  locating: 'Getting your location…',
  denied: 'Location permission denied.',
  timeout: 'Could not get your location. Retrying…',
  unavailable: 'Location unavailable. Retrying…',
  unsupported: 'Browser location is unavailable.',
};
function refreshToday() {
  if (view === 'today' && !app.querySelector('input:focus, textarea:focus, select:focus')) render();
  else syncCompanion();
}

function syncCompanion() {
  const slot = app.querySelector('[data-dt-slot]');
  if (!slot) return;
  companion ??= createDTMascot(slot, {
    size: 48, assetBase: '/assets/dt', decorative: true,
    onStateChange({ reason }) {
      if (reason === 'auto') syncCompanion();
    },
  });
  if (companion.element.parentNode !== slot) slot.appendChild(companion.element);
  if (view === 'import') {
    const state = busy ? 'thinking' : importNeedsAttention ? 'alert' : 'idle';
    if (companion.getState() !== state) companion.setState(state);
    return;
  }
  if (companion.getState() === 'happy') return;

  const risk = ['today', 'chat'].includes(view) ? currentRisk() : null;
  const riskKey = risk && risk.key !== dismissed ? risk.key : null;
  if (riskKey && riskKey !== alertedRiskKey) {
    alertedRiskKey = riskKey;
    clearTimeout(alertTimer);
    companion.setState('alert');
    // Let the supplied 620 ms alert animation finish before showing research.
    alertTimer = setTimeout(() => {
      alertTimer = undefined;
      syncCompanion();
    }, 650);
    return;
  }
  if (riskKey && companion.getState() === 'alert' && alertTimer !== undefined) return;
  const checking = riskKey && research?.key === riskKey && ['checking', 'verifying'].includes(research.status);
  const state = checking || (view === 'chat' && chat.isBusy()) ? 'thinking' : 'idle';
  if (companion.getState() !== state) companion.setState(state);
}
function invalidateLocationRoute() {
  routeGate.invalidate();
  if (routeBatch?.position) {
    routes.clear();
    routeBatch = null;
  }
  anchorRoute = null;
  if (!routeRequestFromStop) routeController?.abort();
  anchorController?.abort();
}
const locationMonitor = createLocationMonitor({
  onState(state) {
    locationState = state;
    if (state !== 'ready') {
      currentPosition = null;
      invalidateLocationRoute();
      routeFeedback = '';
    }
    refreshToday();
    chat.refreshContext();
    if (state !== 'ready') void checkLocationRoute();
  },
  onPosition(point) {
    currentPosition = point;
    if ([...routes.values(), anchorRoute].some(route => route?.position && distanceMetres(route.position, point) >= 100)) {
      invalidateLocationRoute();
    }
    refreshToday();
    chat.refreshContext();
    checkRisk();
    void checkLocationRoute();
  },
});

function startLocationOnToday() {
  if (['today', 'chat'].includes(view) && trip && locationState === 'off') locationMonitor.start();
}

function announce(message = '') {
  status.textContent = message;
}

function show(nextView) {
  if (busy) return;
  if (nextView !== view) importNeedsAttention = false;
  if (nextView === 'chat' && view !== 'chat') chatDate = ['plans', 'edit', 'documents'].includes(view) ? selectedDate : undefined;
  view = nextView;
  announce();
  render();
  window.scrollTo(0, 0);
  app.focus();
  startLocationOnToday();
  if (view === 'today' || view === 'chat') tick();
}

function defaultPlansDate() {
  const dates = tripDates(trip);
  const today = clock(trip.timezone).date;
  return dates.find(date => date >= today) ?? dates.at(-1);
}

function selectDate(date) {
  if (date === selectedDate) return;
  selectedDate = date;
  selectedMapStop = undefined;
}

function editDay(stopId) {
  draft = structuredClone(tripDay(trip, selectedDate));
  openStopId = stopId || chronological(draft.activities)[0]?.id;
  singleStopEdit = Boolean(stopId);
  if (!draft.activities.length) {
    draft.activities.push({ ...blank(), date: selectedDate });
    openStopId = draft.activities[0].id;
  }
  show('edit');
}

function startReview(source = {}) {
  const activities = source.activities ?? [];
  draft = {
    city: source.city || trip?.city || '',
    date: validDate(source.date) ? source.date : '',
    timezone: validTimezone(source.timezone) ? source.timezone : (trip?.timezone || timezone),
    activities: activities.length
      ? activities.map(activity => ({ ...blank(), ...activityFromImport(activity) }))
      : [blank()],
  };
  openStopId = activities.length ? undefined : draft.activities[0].id;
  show('review');
}

function importPage() {
  return `
    ${pageHeading('Import Itinerary', 'Add plans for one or more dates.', { avatar: companionSlot, back: Boolean(trip) })}
    <form id="import-form" class="stack">
      <details class="import-option">
        <summary class="tile">${icon('clipboard')}<span><strong>Paste text</strong>
          <small>e.g. “Lunch at Lau Pa Sat at 12:45”</small></span>${icon('chevron', 'tile-end')}</summary>
        <label class="import-field">Itinerary text<textarea name="text" rows="4" maxlength="12000"
          placeholder="5 Dec 2026 · 12:45 pm · Lunch at Lau Pa Sat&#10;6 Dec 2026 · 3:00 pm · Museum entry"></textarea></label>
      </details>
      <details class="import-option">
        <summary class="tile">${icon('image')}<span><strong>Upload screenshot</strong>
          <small>Import from a chat, notes or itinerary</small></span>${icon('chevron', 'tile-end')}</summary>
        <label class="import-field">Choose a screenshot<input type="file" name="image" accept="image/png,image/jpeg,image/webp">
          <small class="hint">PNG, JPEG or WebP up to 4 MB. Crop out booking codes and personal details.</small></label>
      </details>
      <button class="tile import-option" type="button" data-action="manual">${icon('edit')}
        <span><strong>Enter manually</strong><small>Add your stops one by one</small></span>${icon('chevron', 'tile-end')}</button>
      <button class="primary" type="submit">Import itinerary</button>
      <p class="import-feedback" id="import-feedback" role="status"></p>
    </form>`;
}

function options(values, selected) {
  return Object.entries(values).map(([key, label]) =>
    `<option value="${key}" ${selected === key ? 'selected' : ''}>${label}</option>`).join('');
}

function field(label, name, value, attributes = '') {
  return `<label>${label}<input name="${name}" value="${escape(value)}" ${attributes}></label>`;
}

function placeField(activity) {
  const listId = 'place-results-' + escape(activity.id);
  return `<div class="place-lookup">
    <label>Place or address<input name="place" value="${escape(activity.place)}" maxlength="120"
      data-place-lookup role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${listId}"
      aria-describedby="${listId}-status" autocomplete="off"></label>
    <div class="place-popup" hidden>
      <div id="${listId}" role="listbox" aria-label="Suggested places"></div>
      <p class="maps-source" translate="no">Google Maps</p>
    </div>
    <p id="${listId}-status" class="hint" role="status"></p>
    <p class="hint place-source">${activity.placeAttributions ? placeAttribution(activity.placeAttributions)
      : activity.placeLinked ? 'Google Maps place linked.' : ''}</p>
  </div>`;
}

function placeAttribution(attributions) {
  return '<span class="maps-source" translate="no">Google Maps</span>' + attributions.map(item => {
    let uri;
    try { uri = new URL(item.uri); } catch { /* Show the attribution as text. */ }
    return ' · ' + (uri?.protocol === 'https:' ? `<a href="${escape(uri.href)}" target="_blank" rel="noopener noreferrer">${escape(item.provider)}</a>`
      : escape(item.provider));
  }).join('');
}

function editorPage() {
  const review = view === 'review';
  const single = !review && singleStopEdit;
  const title = review ? 'Review Itinerary' : single ? 'Edit Activity' : 'Edit Plans';
  const stops = draft.activities.slice().sort((a, b) => {
    const date = (a.date || draft.date).localeCompare(b.date || draft.date);
    return date || (a.start || '24:00').localeCompare(b.start || '24:00');
  });
  return `
    ${pageHeading(title, review ? 'Check the dates and stops before saving.' : displayDate(draft.date), { avatar: review, back: true })}
    <form id="editor" class="stack ${single ? 'single-stop-editor' : ''}" novalidate>
      <details class="card trip-summary" ${single ? 'hidden' : ''} ${!draft.city || (!draft.date && stops.some(stop => !stop.date)) ? 'open' : ''}>
        <summary class="tile">
          ${icon('pin')}
          <span><strong>${escape(draft.city || 'Trip details')}</strong>
          <small>${escape(tripSummaryDate(draft.date, draft.timezone))}</small></span>
          ${icon('edit', 'tile-end')}
        </summary>
        <fieldset class="grid editor-fields" aria-label="Trip details">
          ${field('City', 'city', draft.city, 'required maxlength="100" autocomplete="off"')}
          ${field(review ? 'Default date for undated stops' : 'Itinerary date', 'date', draft.date, 'type="date"')}
          ${field('Timezone', 'timezone', draft.timezone, 'required maxlength="80" placeholder="Asia/Singapore"')}
        </fieldset>
      </details>
      ${single ? '' : `<h2 class="section-label">Your itinerary <span>· ${stops.length} ${stops.length === 1 ? 'stop' : 'stops'}</span></h2>`}
      <div class="timeline">
      ${stops.map(activity => `
        <details class="timeline-item activity-editor" data-id="${escape(activity.id)}" name="activity"
          ${openStopId === activity.id ? 'open' : single ? 'hidden' : ''}>
          <summary class="card activity ${activity.scheduling === 'fixed' ? 'fixed' : ''}">
            ${activityBody(activity, { city: draft.city, affordance: 'edit' })}
            ${review && activity.date ? '<small class="hint stop-date">' + displayDate(activity.date) + '</small>' : ''}
          </summary>
          <fieldset class="card stack editor-fields" aria-label="Edit ${escape(activity.title || 'new stop')}">
          <div class="grid">
            ${field('Activity name', 'title', activity.title, 'required maxlength="120"')}
            ${placeField(activity)}
            ${review ? field('Stop date', 'stopDate', activity.date, 'type="date"') : ''}
            ${field('Start time', 'start', activity.start, 'type="time"')}
            ${field('End time', 'end', activity.end, 'type="time"')}
            <label>Schedule <select name="scheduling">${options(schedulingOptions, activity.scheduling)}</select>
              ${activity.scheduling === 'unknown' ? '<small class="hint">Does this stop need to happen at a set time?</small>' : ''}</label>
            <label>Booking <select name="booking">${options(bookingOptions, activity.booking)}</select>
              ${activity.booking === 'unknown' ? '<small class="hint">Do you have a booking for this stop?</small>' : ''}</label>
          </div>
          <div class="between">
            <label class="check"><input type="checkbox" name="done" ${activity.done ? 'checked' : ''}> Completed</label>
            <button type="button" class="plain" data-remove="${draft.activities.indexOf(activity)}">Remove stop</button>
          </div>
          </fieldset>
        </details>`).join('')}
      </div>
      <div class="actions editor-actions">
        ${single ? '' : `<button class="secondary" type="button" data-action="add" ${draft.activities.length >= (review ? 60 : 20) ? 'disabled' : ''}>+ Add stop</button>`}
        <button class="primary" type="submit">${review ? 'Confirm plans' : 'Save changes'}</button>
        <button class="plain" type="button" data-action="cancel">Cancel</button>
      </div>
      <p id="editor-feedback" class="hint" role="status"></p>
    </form>`;
}

function displayDate(date) {
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(date));
}

function tripSummaryDate(date, zone) {
  const prefix = validDate(date) ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(date)) + ' · ' : '';
  const offset = validDate(date) && validTimezone(zone) ? new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, timeZoneName: 'shortOffset',
  }).formatToParts(new Date(date + 'T12:00:00Z')).find(part => part.type === 'timeZoneName')?.value : zone;
  return prefix + (offset || '');
}

function minutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function stopPhotoKey(stop, city) {
  if (stop?.placeId) return 'id:' + stop.placeId;
  const query = (stop?.place || stop?.title || '').trim().toLowerCase();
  return query ? 'q:' + query + '|' + (city || '').trim().toLowerCase() : '';
}

function stopPhotoName(stop, city) {
  if (validPhotoName(stop?.photoName)) return stop.photoName;
  const key = stopPhotoKey(stop, city);
  return key ? placePhotos.get(key) : undefined;
}

function ensurePlacePhotos(stops, city) {
  const unique = new Map();
  for (const stop of stops ?? []) {
    if (validPhotoName(stop?.photoName)) continue;
    const key = stopPhotoKey(stop, city);
    if (!key || placePhotos.has(key) || pendingPlacePhotos.has(key) || unique.has(key)) continue;
    unique.set(key, { key, stop });
    if (unique.size >= 20) break;
  }
  if (!unique.size) return;
  const batch = [...unique.values()];
  for (const item of batch) pendingPlacePhotos.add(item.key);
  post('/api/place-photos', {
    city: city || '',
    stops: batch.map(({ stop }) => ({
      ...(stop.placeId ? { placeId: stop.placeId } : {}),
      query: stop.place || stop.title,
    })),
  }, AbortSignal.timeout(20_000)).then(result => {
    const photos = Array.isArray(result?.photos) ? result.photos : [];
    let updated = false;
    batch.forEach((item, index) => {
      const photoName = validPhotoName(photos[index]) ? photos[index] : null;
      placePhotos.set(item.key, photoName);
      if (photoName) updated = true;
    });
    if (!updated) return;
    if (trip) {
      let persisted = false;
      for (const stop of trip.activities) {
        if (validPhotoName(stop.photoName)) continue;
        const found = placePhotos.get(stopPhotoKey(stop, trip.city));
        if (validPhotoName(found)) {
          stop.photoName = found;
          persisted = true;
        }
      }
      if (persisted) {
        try {
          const activities = trip.activities.map(({ placeInput, placeAttributions, ...stop }) =>
            placeInput === undefined ? stop : { ...stop, place: placeInput, placeLinked: true });
          sessionStorage.setItem(storageKey, JSON.stringify({ ...trip, activities }));
        } catch { /* Session persistence is best-effort. */ }
      }
    }
    if (draft) {
      for (const stop of draft.activities) {
        if (validPhotoName(stop.photoName)) continue;
        const found = placePhotos.get(stopPhotoKey(stop, draft.city));
        if (validPhotoName(found)) stop.photoName = found;
      }
    }
    if (view === 'plans' || view === 'review') render();
    else if (view === 'today') refreshToday();
  }).catch(() => {
    for (const item of batch) placePhotos.set(item.key, null);
  }).finally(() => {
    for (const item of batch) pendingPlacePhotos.delete(item.key);
  });
}

function activityBody(activity, { city, currentTime, affordance, showUnneededBooking = true } = {}) {
  const { title, place, start, end, scheduling, booking, done } = activity;
  const duration = end && start && minutes(end) - minutes(start);
  const endsIn = currentTime && end && minutes(end) - minutes(currentTime);
  const samePlace = place?.toLowerCase() === title.toLowerCase();
  const bookingStatus = booking === 'unknown' ? 'Booking unconfirmed' : bookingOptions[booking];
  const lock = scheduling === 'fixed' || booking === 'confirmed';
  return `<span class="activity-time">${start ? escape(start + (end ? ' – ' + end : '')) : 'Time to confirm'}
      ${currentTime ? '<span class="now-chip">Now</span>' : ''}</span>
    <span class="activity-row">
      ${placeArt(title + ' ' + (place || ''), city, stopPhotoName(activity, city))}
      <span class="activity-copy">
        <strong>${escape(title || 'New stop')}</strong>
        ${place && !samePlace ? `<small>${escape(place)}</small>` : ''}
        ${activity.placeAttributions ? `<small>${placeAttribution([])}${activity.placeAttributions.map(item => ' · ' + escape(item.provider)).join('')}</small>` : ''}
        <small>${duration > 0 ? `${Math.floor(duration / 60) ? Math.floor(duration / 60) + ' hr ' : ''}${duration % 60 ? duration % 60 + ' min ' : ''}· ` : ''}${scheduling === 'unknown' ? 'Schedule unconfirmed' : schedulingOptions[scheduling]}</small>
        <small>${booking !== 'not-required' ? escape(bookingStatus) : showUnneededBooking ? 'No booking required' : ''}${done ? ' · Completed' : ''}</small>
        ${endsIn > 0 ? '<small>Ends in ' + endsIn + ' min</small>' : ''}
      </span>
      ${lock ? icon('lock', 'activity-lock') : ''}
      ${affordance ? icon(affordance, 'tile-end') : ''}
    </span>`;
}

function activityCard(activity, { editable = false, currentTime, showDocuments = false, today = false, next = false } = {}) {
  const appearance = currentTime ? 'current' : activity.scheduling === 'fixed' ? 'fixed' : activity.done ? 'completed' : '';
  const body = activityBody(activity, { city: trip.city, currentTime, showUnneededBooking: editable, affordance: editable ? 'chevron' : undefined });
  const links = showDocuments ? documents.forStop(activity.id) : '';
  return editable
    ? `<button type="button" class="card activity timeline-item ${appearance}" data-edit-stop="${escape(activity.id)}">${body}</button>`
    : `<article class="card activity timeline-item ${appearance}">${body}
      ${links ? '<div class="actions activity-documents">' + links + '</div>' : ''}
      ${today ? todayMapDetails(activity, next) : ''}</article>`;
}

function todayMapDetails(stop, next) {
  const open = (openTodayMapId === undefined && next) || openTodayMapId === stop.id;
  return `<details class="activity-map" data-today-map="${escape(stop.id)}" ${open ? 'open' : ''}>
    <summary>${next ? 'Map and directions' : 'Map'}</summary>
    <div class="stack activity-map-content">
      ${next ? routeCard(stop) : `${todayMapSlot}
        <a href="${escape(directionsURL(stop, 'walking'))}" target="_blank" rel="noopener noreferrer">Open in Google Maps</a>`}
    </div>
  </details>`;
}

const todayMapSlot = '<div data-today-map-slot></div><p class="hint" data-today-map-status role="status"></p>';

function directionsURL(stop, mode, fromStop) {
  const url = new URL('https://www.google.com/maps/dir/');
  const endpoint = activity => {
    const waypoint = stopWaypoint(activity, trip.city);
    const point = todayStopPoints.get(activity.id)?.point;
    if (typeof waypoint === 'string') return { query: waypoint };
    if (!waypoint && point) return { query: point.latitude + ',' + point.longitude };
    return { query: activity.title + ', ' + trip.city, id: waypoint?.placeId };
  };
  const destination = endpoint(stop);
  const params = new URLSearchParams({ api: '1', destination: destination.query, travelmode: mode });
  if (destination.id) params.set('destination_place_id', destination.id);
  if (fromStop) {
    const origin = endpoint(fromStop);
    params.set('origin', origin.query);
    if (origin.id) params.set('origin_place_id', origin.id);
  }
  url.search = params;
  return url.href;
}

function freshRoute(context, mode) {
  const route = routes.get(mode);
  if (route && route.key === context?.key
    && performance.now() - route.receivedAt < 15 * 60 * 1000) return route;
  return null;
}

function todayRouteContext({ current, next } = todayActivities(trip)) {
  if (!next) return null;
  const waypoint = stop => stopWaypoint(stop, trip.city) ?? todayStopPoints.get(stop.id)?.point;
  const destination = waypoint(next);
  const from = current && waypoint(current);
  const fromStop = from ? current : null;
  const position = fromStop ? null : currentPosition;
  return { next, fromStop, position, origin: from || position, destination,
    key: JSON.stringify([revision, fromStop?.id, next.id]) };
}

function routeChoice(context) {
  const fastest = Object.keys(travelModes).reduce((best, mode) => {
    const estimate = freshRoute(context, mode);
    return estimate && (!best || estimate.seconds < freshRoute(context, best).seconds) ? mode : best;
  }, null);
  const chosen = routeSelection?.key === context?.key && freshRoute(context, routeSelection.mode) ? routeSelection.mode : null;
  return { fastest, mode: chosen || fastest };
}

function routeDuration(seconds) {
  const minutes = Math.ceil(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? hours + ' hr' + (remainder ? ' ' + remainder + ' min' : '') : minutes + ' min';
}

const externalRouteIcon = '<svg class="route-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M13 5h6v6m0-6-8 8m7 1v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4"/></svg>';

function routeCard(next) {
  const context = todayRouteContext();
  const { fastest, mode } = routeChoice(context);
  const route = freshRoute(context, mode);
  const deadline = route && mode !== 'transit' && leaveBy(next.start, route.seconds);
  const origin = context?.fromStop ? 'From ' + context.fromStop.title : context?.position ? 'From your current location' : '';
  const checkedAt = route && Number.isFinite(Date.parse(route.checkedAt)) ? clock(trip.timezone, new Date(route.checkedAt)).time : '';
  const feedback = routeFeedback || (!context?.origin && !routeBusy ? locationMessages[locationState] : '');
  return `<div class="route stack">
    ${origin ? '<p class="hint">' + escape(origin) + '</p>' : ''}
    <div class="route-modes" role="group" aria-label="Travel mode">${Object.entries(travelModes).map(([option, item]) => {
      const estimate = freshRoute(context, option);
      return `<button type="button" class="${option === mode ? 'primary' : 'secondary'}" data-mode="${option}"
        aria-pressed="${option === mode}" ${estimate ? '' : 'disabled'}>${item.label}<span>${estimate ? routeDuration(estimate.seconds) : routeBusy ? 'Checking…' : 'Unavailable'}</span></button>`;
    }).join('')}</div>
    ${route ? `<p class="route-estimate" role="status"><strong>${routeDuration(route.seconds)}</strong> <span class="hint">${mode === fastest
      ? 'Fastest available · ' : ''}${travelModes[mode].label}</span></p>` : ''}
    ${todayMapSlot}
    ${deadline ? `<p class="departure">Leave by <strong>${deadline.time}</strong>${deadline.daysEarlier ? ' · ' + deadline.daysEarlier + ' day(s) before' : ''} <span class="hint">· 10 min buffer</span></p>` : ''}
    ${route ? `<p class="hint"><span class="maps-source" translate="no">Google Maps</span> estimate${checkedAt ? ' · ' + checkedAt : ''}${mode === 'transit' ? '. Confirm departure times in Google Maps.' : ''}</p>` : ''}
    <p class="hint" id="route-feedback" role="status">${escape(feedback || '')}</p>
    ${route && !route.encodedPath ? `<details class="route-fallback"><summary>Map preview unavailable</summary><p class="hint">${route.encodedPath === undefined
      ? 'The embedded map needs a configured Google Maps browser key.'
      : 'Google returned a travel time without a map path for this route.'}</p></details>` : ''}
    <div><a class="button-link primary route-action-icon" href="${escape(directionsURL(next, mode || 'walking', context?.fromStop))}" target="_blank" rel="noopener noreferrer">Open in Google Maps${externalRouteIcon}</a></div>
  </div>
  ${Object.entries(travelModes).some(([option, item]) => item.beta && freshRoute(context, option))
    ? '<p class="hint route-advisory">Google Maps beta routes for walking, bikes, and motorbikes may omit sidewalks or paths.</p>' : ''}`;
}

function riskCard(local, risk) {
  if (!risk || dismissed === risk.key) return '';
  const task = research?.key === risk.key ? research : null;
  const proposal = risk.move && ['proposal', 'verifying'].includes(task?.status) ? task.proposal : null;
  const evidence = task?.evidence ?? [];
  const checking = ['checking', 'verifying'].includes(task?.status);
  const ready = proposal && approvable(task, risk, local);
  const showComparison = proposal && shownProposalKey === risk.key;
  const conflicting = risk.before.find(stop => stop.end > risk.deadline.time);
  const preserved = trip.activities.filter(stop => !stop.done &&
    (stop.scheduling === 'fixed' || stop.booking === 'confirmed'));
  const comparison = (heading, start, end, updated) => `<div class="comparison-column ${updated ? 'updated' : ''}">
    <h3>${heading}${updated ? icon('check') : ''}</h3>
    ${chronological([...preserved, { title: risk.move.title, start, end, changed: true }]).map(stop =>
      `<div class="comparison-stop ${stop.changed ? 'changed' : ''}">
        <strong>${stop.start ? escape(stop.start + (stop.end ? ' – ' + stop.end : '')) : 'Time to confirm'}</strong>
        <span>${escape(stop.title)}</span>
        ${stop.changed ? '' : `<small>${icon('lock')} Protected</small>`}
      </div>`).join('')}
    </div>`;
  return `<section class="card stack replan ${showComparison ? 'replan-open' : ''}" aria-labelledby="${showComparison ? 'replan-heading' : 'detour-alert'}">
    ${!showComparison ? `
    <div class="assistant-label">${companionSlot}<div><strong>Detour</strong><p>Plan update</p></div></div>
    <div class="alert-copy">
    <h2 id="detour-alert">${icon('warning')} ${escape(risk.anchor.title)} may be at risk</h2>
    <p>${risk.late ? 'The buffered departure time has passed.' : conflicting
    ? escape(conflicting.title) + ' runs past the buffered departure time of ' + risk.deadline.time + '.'
    : 'It’s time to leave for this commitment.'}</p>
    </div>` : ''}
    ${task?.status === 'checking' ? '<p role="status">Detour is checking walking routes with Gemini and Google Maps…</p>' : ''}
    ${task?.status === 'verifying' ? '<p role="status">Rechecking walking times before updating Plans…</p>' : ''}
    ${task?.message ? '<p role="status">' + escape(task.message) + '</p>' : ''}
    ${!risk.move && !risk.late ? '<p>Detour needs a flexible stop and confirmed times for the surrounding stops to suggest a change. Check Plans.</p>' : ''}
    ${showComparison ? `<div class="stack proposal-details" id="replan-suggestion" tabindex="-1">
      <div class="between"><div class="assistant-label">${companionSlot}<h2 id="replan-heading">Replan Suggestion</h2></div>
        <button type="button" class="icon-button back-button" data-action="close-replan" aria-label="Close replan suggestion">${icon('close')}</button></div>
      ${demo ? '<p class="hint demo-note">Demo context · browser clock and location may be simulated.</p>' : ''}
      <p>${escape(proposal.reason)}</p>
      <div class="comparison" aria-label="Before and after schedule">
        ${comparison('Current Plan', risk.move.start, risk.move.end, false)}
        ${icon('arrow')}
        ${comparison('Updated Plan', proposal.start, proposal.end, true)}
      </div>
      <h3>What’s changed</h3>
      <p>Move ${escape(risk.move.title)} to ${escape(proposal.start + ' – ' + proposal.end)}.</p>
      ${!ready && !checking && !risk.late ? '<p>Refresh the proposal with the current walking times before approving.</p>' : ''}
    </div>` : ''}
    ${(showComparison || !proposal) && (evidence.length || proposal?.tradeOff) ? `<details class="evidence">
      <summary>Route evidence and trade-offs</summary>
      ${proposal?.tradeOff ? '<p>' + escape(proposal.tradeOff) + '</p>' : ''}
      ${evidence.length ? `<ul>${evidence.map(leg => '<li>' + escape(leg.label) + ' · ' + (leg.source === 'google-maps'
    ? Math.ceil(leg.seconds / 60) + ' min walk + 10 min buffer (checked ' + escape(
      new Date(leg.checkedAt).toLocaleTimeString([], { timeZone: trip.timezone, hour: '2-digit', minute: '2-digit' })) + ')'
    : leg.source === 'same-place' ? 'Same itinerary location' : 'Walking time unavailable') + '</li>').join('')}</ul>` : ''}
      ${evidence.some(leg => leg.source === 'google-maps') ? '<p class="maps-source" translate="no">Google Maps</p>' : ''}
    </details>` : ''}
    <div class="stack replan-actions">
      ${proposal && !showComparison ? '<button class="primary" type="button" data-action="show-replan">See replan suggestion</button>' : ''}
      ${ready && showComparison ? `<button class="primary" type="button" data-action="approve" ${checking ? 'disabled' : ''}>${checking ? 'Checking walking times…' : 'Apply Changes'}</button>` : ''}
      ${!checking && risk.move && !risk.late && !ready ? '<button class="secondary" type="button" data-action="retry-replan">Check again</button>' : ''}
      <button class="secondary" type="button" data-action="dismiss">Keep My Plan</button>
      <a class="evidence-link" href="${escape(directionsURL(risk.anchor, 'walking'))}" target="_blank" rel="noopener noreferrer">Walking directions to commitment</a>
    </div>
  </section>`;
}

function undoCard() {
  return undo ? `<div class="card mint between">
    <p>${undo.title ? 'Moved ' + escape(undo.title) + ' to ' + undo.start + '–' + undo.end + '.' : 'Detour changes applied.'}</p>
    <button type="button" class="secondary" data-action="undo">Undo change</button>
  </div>` : '';
}

function todayPage() {
  const { current, next, local, activities } = todayActivities(trip);
  const risk = currentRisk(local);
  const alert = riskCard(local, risk);
  if (alert && shownProposalKey === risk?.key && research?.key === risk.key && research.proposal
    && ['proposal', 'verifying'].includes(research.status)) return alert;
  const uncertain = activities.some(activity => !activity.done &&
    (!activity.start || !activity.end || activity.scheduling === 'unknown'));
  const remaining = activities.filter(activity => !activity.done && activity.id !== current?.id && activity.id !== next?.id);
  const later = chronological(remaining.filter(activity => activity.scheduling === 'fixed' || activity.booking === 'confirmed'
    || (activity.start && activity.start > local.time)));
  const completed = chronological(activities.filter(activity => activity.done));
  const checks = todayEvidence?.date === local.date ? todayEvidence : undefined;
  return `${pageHeading('Today', displayDate(local.date), { avatar: alert ? false : companionSlot })}
  <div class="stack" id="today-cards">
    ${demo ? '<p class="hint demo-note">Demo context · browser clock and location may be simulated.</p>' : ''}
    ${activities.length ? '' : '<p class="hint">No stops are planned for today.</p>'}
    ${undoCard()}
    ${scheduleWarnings(chronological(activities), checks?.legs)}
    ${alert}
    ${anchorFeedback ? '<p class="hint" role="status">' + escape(anchorFeedback) + '</p>' : ''}
    <section class="timeline" aria-label="Today’s itinerary">
      ${current ? activityCard(current, { currentTime: local.time, showDocuments: true, today: true }) : ''}
      <h2 class="section-label">Next up</h2>
      ${next ? activityCard(next, { showDocuments: true, today: true, next: true }) : '<div class="card"><p>No upcoming timed stop is known.</p></div>'}
      ${later.map(activity => activityCard(activity, { today: true })).join('')}
    </section>
    ${completed.length ? `<details class="card"><summary>Completed · ${completed.length}</summary><div class="timeline">${completed.map(activity => activityCard(activity)).join('')}</div></details>` : ''}
    ${uncertain ? '<p class="hint">Some stops have missing times or unconfirmed scheduling. You can update them in Plans.</p>' : ''}
    <div class="actions"><button type="button" class="secondary with-icon" data-action="chat">${icon('chat')} Ask Detour</button>
      <button type="button" class="plain" data-action="plans">View all plans</button></div>
  </div>`;
}

function scheduleWarnings(stops, legs) {
  const conflicts = scheduleConflicts(stops, legs);
  if (!conflicts.length) return '';
  return `<section class="alert-copy schedule-warnings" aria-label="Schedule conflicts">
    <strong>Schedule conflicts</strong><ul>${conflicts.map(({ from, to, kind, seconds }) => `<li>
    ${escape(from.title)} and ${escape(to.title)} ${kind === 'overlap'
      ? 'overlap (' + escape(from.start + '–' + from.end + ' and ' + to.start + '–' + to.end) + ').'
      : 'are too close together for the ' + Math.ceil(seconds / 60) + ' min walk estimated by Google Maps.'}</li>`).join('')}</ul>
    ${conflicts.some(conflict => conflict.kind === 'travel')
      ? '<p class="hint">Google Maps walking routes are in beta and may lack clear pedestrian paths.</p>' : ''}
  </section>`;
}

function planMapPage(stops, evidence) {
  const points = evidence?.points;
  const legs = evidence?.legs;
  return `<section class="card stack" aria-label="Itinerary map">
    <div id="plan-map-slot"><p class="hint" role="status">${points ? '' : 'Finding stops on Google Maps…'}</p></div>
    ${points?.some(point => !point) ? '<p class="hint">Some stops could not be located. Check their addresses in Plans.</p>' : ''}
    ${legs?.some(leg => leg?.source === 'google-maps' && !leg.encodedPath) ? '<p class="hint">Some walking paths are unavailable on the map.</p>' : ''}
    ${points?.some(point => point?.attributions?.length) ? '<p class="hint">Place data · '
      + escape([...new Set(points.flatMap(point => point?.attributions ?? []))].join(', ')) + '</p>' : ''}
    <ol class="plan-map-list">${stops.map((stop, index) => {
      const leg = legs?.[index - 1];
      return `<li>
        ${index ? '<p class="hint plan-leg">' + (leg?.source === 'same-place' ? 'Same location' : leg
          ? Math.ceil(leg.seconds / 60) + ' min walk · Google Maps'
          : legs ? 'Walking estimate unavailable' : 'Checking walking time…') + '</p>' : ''}
        <button type="button" class="plan-stop" data-map-stop="${escape(stop.id)}" aria-pressed="${stop.id === selectedMapStop}">
          <span class="stop-number">${index + 1}</span><span><strong>${escape(stop.title)}</strong>
            <small>${escape(stop.start || 'Time to confirm')}${stop.place ? ' · ' + escape(stop.place) : ''}</small></span>
        </button>
        ${stopWaypoint(stop) ? `<a class="plan-stop-directions" data-stop-directions="${escape(stop.id)}"
          href="${directionsURL(stop, 'walking')}" target="_blank" rel="noopener noreferrer"
          ${stop.id === selectedMapStop ? '' : 'hidden'}>Open in Google Maps</a>` : ''}</li>`;
    }).join('')}</ol>
    ${legs?.some(leg => leg?.source === 'google-maps') ? '<p class="hint">Google Maps walking routes are in beta and may lack clear pedestrian paths.</p>' : ''}
  </section>`;
}

function plansPage() {
  const dates = tripDates(trip);
  const stops = chronological(tripDay(trip, selectedDate).activities);
  const evidence = planEvidence?.date === selectedDate ? planEvidence : undefined;
  return `${pageHeading('Plans', displayDate(selectedDate), { avatar: companionSlot })}
    <div class="stack">
      <div class="plan-dates" role="group" aria-label="Itinerary dates">
      ${dates.map(date => `<button type="button" class="secondary" data-plan-date="${date}" aria-pressed="${date === selectedDate}"
        aria-label="${displayDate(date)}">${new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(date))}</button>`).join('')}
      </div>
      <div class="plan-view" role="group" aria-label="Plans view">
        <button type="button" data-plans-mode="list" aria-pressed="${plansMode === 'list'}">List</button>
        <button type="button" data-plans-mode="map" aria-pressed="${plansMode === 'map'}">Map</button>
      </div>
      ${undoCard()}
      ${scheduleWarnings(stops, evidence?.legs)}
      ${!stops.length ? '<p class="card">No stops planned for this date.</p>' : plansMode === 'map' ? planMapPage(stops, evidence)
        : `<section aria-label="Activities" class="timeline">${stops.map(activity => activityCard(activity, { editable: true })).join('')}</section>`}
      ${plansMode === 'list' && evidence?.legs?.some(leg => !leg) ? '<p class="hint">Some walking estimates are unavailable. Check the stop addresses or open Google Maps.</p>' : ''}
      <div class="actions">
        <button class="secondary with-icon" type="button" data-action="edit">${icon('edit')} ${stops.length ? 'Edit plans' : 'Add stop'}</button>
        <button class="secondary" type="button" data-action="documents">Documents</button>
        <button class="plain" type="button" data-action="replace">Import another itinerary</button>
      </div>
      <details class="card">
        <summary>Add a day</summary>
        <form class="actions new-day" id="add-day">
          ${field('Date', 'date', '', 'type="date" required')}
          <button type="submit" class="secondary">Add day</button>
        </form>
      </details>
    </div>`;
}

function checkItinerary(date, kind) {
  let evidence = kind === 'plans' ? planEvidence : todayEvidence;
  if (evidence?.date !== date || performance.now() - evidence.created >= 5 * 60_000) {
    evidence = itineraryEvidence.get(date);
    if (!evidence || performance.now() - evidence.created >= 5 * 60_000) {
      evidence?.controller.abort();
      evidence = { date, controller: new AbortController(), created: performance.now() };
      itineraryEvidence.set(date, evidence);
    }
    if (kind === 'plans') planEvidence = evidence;
    else todayEvidence = evidence;
  }
  const stops = chronological(tripDay(trip, date).activities);
  if (!evidence.routesRequested && stops.length > 1) {
    evidence.routesRequested = true;
    load('legs', '/api/itinerary-routes', stops.map(stop => stopWaypoint(stop, trip.city)), stops.length - 1);
  }
  if (kind === 'plans' && plansMode === 'map' && stops.length && !evidence.pointsRequested) {
    evidence.pointsRequested = true;
    load('points', '/api/itinerary-points', stops.map(stop => stopWaypoint(stop)), stops.length);
  }
  async function load(field, endpoint, waypoints, length) {
    const { signal } = evidence.controller;
    try {
      const result = await post(endpoint, { city: trip.city, stops: waypoints }, AbortSignal.any([signal, AbortSignal.timeout(30_000)]));
      evidence[field] = result[field];
    } catch {
      if (!signal.aborted) evidence[field] = Array(length).fill(null);
    }
    if (signal.aborted) return;
    if (view === 'plans' && selectedDate === date) render();
    if (view === 'today' && clock(trip.timezone).date === date) refreshToday();
  }
}

function render() {
  nav.hidden = !trip;
  document.body.dataset.view = view;
  document.body.classList.toggle('has-nav', Boolean(trip));
  for (const button of nav.querySelectorAll('button')) {
    if (button.dataset.view === view || (['edit', 'documents'].includes(view) && button.dataset.view === 'plans')) {
      button.setAttribute('aria-current', 'page');
    } else {
      button.removeAttribute('aria-current');
    }
  }
  if (view === 'today' || view === 'plans') {
    const activeDate = view === 'today' ? clock(trip.timezone).date : selectedDate;
    checkItinerary(activeDate, view);
    ensurePlacePhotos(tripDay(trip, activeDate).activities, trip.city);
  } else if (view === 'review' && draft) {
    ensurePlacePhotos(draft.activities, draft.city);
  }
  const content = view === 'today' ? todayPage() : view === 'plans' ? plansPage() : view === 'chat' ? chat.page()
    : view === 'documents' ? `${pageHeading('Documents', displayDate(selectedDate), { avatar: false, back: true })}${documents.page()}`
    : view === 'review' || view === 'edit' ? editorPage() : importPage();
  if (view === 'today' && renderedToday === content) {
    syncCompanion();
    return;
  }
  const openDetails = view === 'today' ? [...app.querySelectorAll('.evidence[open], .route-fallback[open]')].map(details => details.className) : [];
  renderedToday = view === 'today' ? content : undefined;
  const previousDates = app.querySelector('.plan-dates');
  if (previousDates) dateScroll = previousDates.scrollLeft;
  const pendingDay = app.querySelector('#add-day input')?.value;
  const dayFormOpen = app.querySelector('#add-day')?.closest('details').open;
  const focused = document.activeElement?.dataset;
  unmountPlaceAutocomplete?.();
  app.innerHTML = content;
  const editor = app.querySelector('#editor');
  unmountPlaceAutocomplete = editor ? mountPlaceAutocomplete(editor, post, escape) : undefined;
  syncCompanion();
  for (const name of openDetails) {
    const details = app.getElementsByClassName(name)[0];
    if (details) details.open = true;
  }
  syncTodayMap();
  const dateBar = app.querySelector('.plan-dates');
  if (dateBar) {
    dateBar.scrollLeft = dateScroll;
    const active = dateBar.querySelector('[aria-pressed=true]');
    if (active && (active.offsetLeft < dateBar.scrollLeft || active.offsetLeft + active.offsetWidth > dateBar.scrollLeft + dateBar.clientWidth)) {
      dateBar.scrollLeft = active.offsetLeft - 8;
    }
    const dayForm = app.querySelector('#add-day');
    dayForm.elements.date.value = pendingDay || '';
    dayForm.closest('details').open = Boolean(dayFormOpen);
    for (const [key, attribute] of [['planDate', 'plan-date'], ['plansMode', 'plans-mode'], ['mapStop', 'map-stop']]) {
      if (focused?.[key]) app.querySelector('[data-' + attribute + '="' + CSS.escape(focused[key]) + '"]')?.focus({ preventScroll: true });
    }
  }
  const mapSlot = app.querySelector('#plan-map-slot');
  if (mapSlot && planEvidence?.points) {
    const stops = chronological(tripDay(trip, selectedDate).activities);
    mountPlanMap(mapSlot, planEvidence, stops, selectedMapStop, highlightMapStop);
  }
}

function syncTodayMap() {
  const details = app.querySelector('[data-today-map][open]');
  if (!details) return;
  const { activities, next } = todayActivities(trip);
  const stop = activities.find(activity => activity.id === details.dataset.todayMap);
  if (!stop) return;
  const slot = details.querySelector('[data-today-map-slot]');
  const status = details.querySelector('[data-today-map-status]');
  const context = todayRouteContext();
  const route = next?.id === stop.id ? freshRoute(context, routeChoice(context).mode)?.encodedPath : null;
  if (route) {
    status.textContent = '';
    mountRouteMap(slot, route);
    return;
  }
  const lookup = lookupTodayPoint(stop);
  if (!lookup.point) {
    slot.replaceChildren();
    status.textContent = lookup.point === null
      ? 'Stop location unavailable. Check its address in Plans or open Google Maps.'
      : 'Finding this stop on Google Maps…';
    return;
  }
  status.textContent = lookup.point.attributions?.length ? 'Place data · ' + lookup.point.attributions.join(', ') : '';
  mountRouteMap(slot, lookup.point);
}

function lookupTodayPoint(stop) {
  let lookup = todayStopPoints.get(stop.id);
  if (!lookup) {
    lookup = { controller: new AbortController() };
    todayStopPoints.set(stop.id, lookup);
    const signal = AbortSignal.any([lookup.controller.signal, AbortSignal.timeout(15_000)]);
    void post('/api/itinerary-points', { city: trip.city, stops: [stopWaypoint(stop) ?? stop.title] }, signal)
      .then(({ points }) => { lookup.point = points[0] ? { ...points[0], title: stop.title } : null; })
      .catch(() => { lookup.point = null; })
      .finally(() => {
        if (!lookup.controller.signal.aborted && view === 'today') {
          syncTodayMap();
          void checkLocationRoute();
        }
      });
  }
  return lookup;
}

function highlightMapStop(id) {
  selectedMapStop = id;
  for (const button of app.querySelectorAll('[data-map-stop]')) button.setAttribute('aria-pressed', String(button.dataset.mapStop === id));
  for (const link of app.querySelectorAll('[data-stop-directions]')) link.hidden = link.dataset.stopDirections !== id;
  selectMapStop(id);
}

function readEditor() {
  const form = document.querySelector('#editor');
  const details = new FormData(form);
  draft = {
    preferences: draft.preferences,
    city: details.get('city').trim(), date: details.get('date'), timezone: details.get('timezone').trim(),
    activities: [...form.querySelectorAll('.activity-editor')].map(section => {
      const values = Object.fromEntries([...section.querySelectorAll('input,select')].map(input => [input.name, input.value]));
      const original = draft.activities.find(stop => stop.id === section.dataset.id);
      const input = section.querySelector('[name=place]');
      const match = selectedPlace(input);
      const unchanged = !input.dataset.manualPlaceEdit && values.place === original?.place;
      const sameTitle = values.title.trim() === (original?.title || '');
      return { ...activityFromImport({ ...values, date: values.stopDate ?? original?.date }), id: section.dataset.id, done: section.querySelector('[name=done]').checked,
        ...(match ? { placeId: match.id, place: match.address, placeInput: match.typed, placeAttributions: match.attributions }
          : unchanged && original.placeId ? {
            placeId: original.placeId, place: original.place, placeInput: original.placeInput, placeAttributions: original.placeAttributions,
            placeLinked: original.placeLinked,
            ...(validPhotoName(original.photoName) ? { photoName: original.photoName } : {}),
          } : unchanged && sameTitle && validPhotoName(original?.photoName) ? { photoName: original.photoName } : {}) };
    }).sort((a, b) => draft.activities.findIndex(stop => stop.id === a.id)
      - draft.activities.findIndex(stop => stop.id === b.id)),
  };
}

async function post(path, body, signal) {
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  const result = await response.json();
  if (response.status === 404 && path === '/api/routes' && result.error === 'Not found.') {
    throw new Error('This Detour server is missing the route endpoint. Restart the server, then refresh and try again.');
  }
  if (!response.ok) throw new Error(result.error);
  return result;
}

function screenshot(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ mimeType: file.type, data: reader.result.split(',')[1] });
    reader.onerror = () => reject(new Error('Could not read the screenshot. Try choosing it again.'));
    reader.readAsDataURL(file);
  });
}

async function importSubmit(form) {
  if (busy) return;
  const text = form.elements.text.value.trim();
  const file = form.elements.image.files[0];
  const feedback = document.querySelector('#import-feedback');
  function showImportError(message) {
    importNeedsAttention = true;
    feedback.className = 'import-feedback error';
    feedback.textContent = message;
    syncCompanion();
  }
  if (Boolean(text) === Boolean(file)) {
    showImportError('Choose either pasted text or a screenshot.');
    return;
  }
  if (file && (file.size > 4 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) {
    showImportError('Choose a PNG, JPEG or WebP screenshot up to 4 MB.');
    return;
  }
  busy = true;
  importNeedsAttention = false;
  const controls = [...form.elements];
  controls.forEach(control => { control.disabled = true; });
  feedback.className = 'import-feedback loading';
  feedback.textContent = 'Reading your itinerary with Gemini…';
  syncCompanion();
  try {
    const result = await post('/api/import', file ? { image: await screenshot(file) } : { text });
    busy = false;
    startReview(result);
  } catch (error) {
    busy = false;
    showImportError(error.message || 'Import did not finish. You can try again or enter the plan manually.');
  } finally {
    busy = false;
    controls.forEach(control => { control.disabled = false; });
  }
}

function showEditorError(message, field) {
  const feedback = document.querySelector('#editor-feedback');
  feedback.textContent = message;
  if (field) {
    field.closest('details').open = true;
    field.closest('label').append(feedback);
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', feedback.id);
    field.focus();
  }
}

function saveEditor(form) {
  readEditor();
  if (!draft.city) {
    showEditorError('Enter the city for this trip.', form.elements.city);
    return;
  }
  if (!validTimezone(draft.timezone)) {
    showEditorError('Enter a timezone such as Asia/Singapore.', form.elements.timezone);
    return;
  }
  if (view === 'review' && !draft.activities.length) {
    showEditorError('Add at least one stop to save your plans.');
    return;
  }
  const stops = form.querySelectorAll('.activity-editor');
  const unnamed = draft.activities.find(activity => !activity.title);
  const editField = (stop, name) => [...stops].find(section => section.dataset.id === stop.id)?.querySelector('[name=' + name + ']');
  if (unnamed) {
    showEditorError('Enter a name for this stop or remove it.', editField(unnamed, 'title'));
    return;
  }
  const invalidTime = draft.activities.findIndex(activity => activity.start && activity.end && activity.end <= activity.start);
  if (invalidTime !== -1) {
    const { title, start, end } = draft.activities[invalidTime];
    showEditorError(title + ' ends at ' + end + ' and starts at ' + start
      + '. Choose a later end time on the same day, or leave the end time blank.', editField(draft.activities[invalidTime], 'end'));
    return;
  }
  const undated = draft.activities.find(stop => !validDate(stop.date) && !validDate(draft.date));
  if (undated) {
    showEditorError('Choose a date for this stop or a default date for undated stops.', editField(undated, 'stopDate'));
    return;
  }
  const editing = view === 'edit';
  if (editing && !validDate(draft.date)) {
    showEditorError('Choose a date for this itinerary.', form.elements.date);
    return;
  }
  if (!editing && trip && (draft.city.toLowerCase() !== trip.city.toLowerCase() || draft.timezone !== trip.timezone)) {
    showEditorError('This trip uses ' + trip.city + ' and ' + trip.timezone + '. Check the imported city and timezone before adding stops.',
      draft.city.toLowerCase() !== trip.city.toLowerCase() ? form.elements.city : form.elements.timezone);
    return;
  }
  const adding = draft.activities.map(stop => ({ ...stop, date: editing ? draft.date : (stop.date || draft.date) }));
  const previous = editing ? replaceTripDay(trip, selectedDate, []) : trip;
  const next = {
    ...(trip ?? { city: draft.city, timezone: draft.timezone, date: adding.map(stop => stop.date).sort()[0] }),
    ...(editing ? { city: draft.city, timezone: draft.timezone, dates: [...tripDates(trip), draft.date] } : {}),
    activities: [...(previous?.activities ?? []), ...adding],
  };
  const dates = tripDates(next);
  const fullDate = dates.find(date => tripDay(next, date).activities.length > 20);
  if (fullDate) {
    showEditorError(displayDate(fullDate) + ' has more than 20 stops. Remove stops from the draft or choose another date.');
    return;
  }
  const hadTrip = Boolean(trip);
  undo = null;
  saveTrip({ ...next, dates });
  selectDate(editing ? draft.date : hadTrip ? adding.map(stop => stop.date).sort()[0] : defaultPlansDate());
  show(hadTrip ? 'plans' : 'today');
  companion?.setState('happy');
  announce('Plans saved.');
}

function saveTrip(nextTrip) {
  trip = { ...nextTrip, revision: ++revision };
  routeController?.abort();
  anchorController?.abort();
  routes.clear();
  routeBatch = null;
  anchorRoute = null;
  anchorFeedback = '';
  research?.controller?.abort();
  research = null;
  routeFeedback = '';
  const activities = trip.activities.map(({ placeInput, placeAttributions, ...stop }) =>
    placeInput === undefined ? stop : { ...stop, place: placeInput, placeLinked: true });
  for (const evidence of itineraryEvidence.values()) evidence.controller.abort();
  for (const lookup of todayStopPoints.values()) lookup.controller.abort();
  todayStopPoints.clear();
  itineraryEvidence.clear();
  planEvidence = todayEvidence = undefined;
  try { sessionStorage.setItem(storageKey, JSON.stringify({ ...trip, activities })); } catch { /* Keep the trip usable. */ }
}

function rememberDismissal(key) {
  dismissed = key;
  try { sessionStorage.setItem(dismissalKey, key); } catch { /* Keep dismissal in memory. */ }
}

function matchesOrigin(first, second) {
  return Boolean(first && second && distanceMetres(first, second) < 100);
}

function currentRisk(local = todayActivities(trip).local) {
  if (!anchorRoute || anchorRoute.revision !== revision || performance.now() - anchorRoute.receivedAt >= 5 * 60_000) return null;
  return detectRisk(tripDay(trip, local.date), local, anchorRoute);
}

function approvable(task, risk, local) {
  return risk && risk.key === task.key && dismissed !== risk.key && !risk.late
    && performance.now() - task.receivedAt < 5 * 60_000 && matchesOrigin(task.origin, anchorRoute?.origin)
    && validateProposal(tripDay(trip, local.date), local, risk, task.proposal, task.evidence);
}

function checkRisk(retry = false) {
  if (!trip || !['today', 'chat'].includes(view) || document.hidden || chat.isBusy()) return;
  const local = todayActivities(trip).local;
  const risk = currentRisk(local);
  if (!risk?.move || risk.late || dismissed === risk.key) return;
  if (research?.key === risk.key && (!retry || ['checking', 'verifying'].includes(research.status))) return;
  if (retry) shownProposalKey = undefined;
  research?.controller?.abort();
  const task = { key: risk.key, status: 'checking', origin: anchorRoute.origin, controller: new AbortController() };
  research = task;
  refreshToday();
  void runResearch(task, risk, local);
}

function agentInput(risk, local, origin = anchorRoute.origin) {
  return { trip: tripDay(trip, local.date), local, anchorId: risk.anchor.id, origin: { latitude: origin.latitude, longitude: origin.longitude } };
}

async function runResearch(task, risk, local) {
  const timeout = setTimeout(() => task.controller.abort(), 70_000);
  try {
    const result = await post('/api/replan', agentInput(risk, local), task.controller.signal);
    if (research !== task) return;
    Object.assign(task, result, { receivedAt: performance.now() });
  } catch (error) {
    if (research === task) Object.assign(task, { status: 'error', message: error.name === 'AbortError'
      ? 'Detour’s walking checks were interrupted. Try again.' : error.message });
  } finally {
    clearTimeout(timeout);
    refreshToday();
  }
}

async function approveChange() {
  const task = research;
  const local = todayActivities(trip).local;
  const risk = currentRisk(local);
  if (task?.status !== 'proposal' || !approvable(task, risk, local)) {
    announce('Refresh the proposal before approving it.');
    refreshToday();
    return;
  }
  task.status = 'verifying';
  task.controller = new AbortController();
  const origin = currentPosition;
  if (!origin) {
    Object.assign(task, { status: 'error', message: 'Current location is unavailable. Check again when location returns.' });
    refreshToday();
    return;
  }
  const timeout = setTimeout(() => task.controller.abort(), 30_000);
  refreshToday();
  try {
    const result = await post('/api/replan/verify', { ...agentInput(risk, local, origin), proposal: task.proposal }, task.controller.signal);
    if (research !== task) return;
    const now = todayActivities(trip).local;
    const updated = currentRisk(now);
    if (result.status !== 'verified' || document.hidden || view !== 'today'
      || !matchesOrigin(origin, currentPosition)
      || !approvable(task, updated, now) || !validateProposal(tripDay(trip, now.date), now, updated, task.proposal, result.evidence)) {
      Object.assign(task, { status: 'error', evidence: result.evidence,
        message: result.message || 'The route or schedule changed during verification. Check again.' });
      return;
    }
    const { start, end } = task.proposal;
    const { move, anchor } = updated;
    const activities = trip.activities.filter(stop => stop.id !== move.id);
    activities.splice(activities.findIndex(stop => stop.id === anchor.id) + 1, 0, { ...move, start, end });
    undo = { trip, title: move.title, start, end, anchorId: anchor.id, moveId: move.id };
    saveTrip({ ...trip, activities });
    announce('Schedule change applied.');
    app.focus();
    refreshToday();
    companion?.setState('happy');
    tick();
  } catch (error) {
    if (research === task) Object.assign(task, { status: 'error', message: error.name === 'AbortError'
      ? 'Walking-time verification was interrupted. Check again.' : error.message });
  } finally {
    clearTimeout(timeout);
    refreshToday();
  }
}

async function checkAnchorRoute(origin) {
  if (!['today', 'chat'].includes(view) || document.hidden || anchorController) return false;
  const { next, local } = todayActivities(trip);
  const anchor = replanContext(tripDay(trip, local.date), local)?.anchor;
  if (!anchor) return false;
  const hour = leaveBy(anchor.start, 0, 60);
  if (!hour.daysEarlier && local.time < hour.time) return false;
  if (anchorRoute?.id === anchor.id && anchorRoute.revision === revision
    && matchesOrigin(anchorRoute.origin, origin) && performance.now() - anchorRoute.receivedAt < 5 * 60_000) return false;
  if (view === 'today' && anchor.id === next?.id && routeBatch?.position && freshRoute(todayRouteContext(), 'walking')) return false;
  const markSuccess = routeGate.claim(revision + ':commitment:' + anchor.id, origin);
  if (!markSuccess) return false;
  const baseRevision = revision;
  const controller = new AbortController();
  anchorController = controller;
  const timeout = setTimeout(() => controller.abort(), 30_000);
  anchorFeedback = 'Checking the walk to ' + anchor.title + ' with Google Maps…';
  refreshToday();
  try {
    const result = await post('/api/walking-route', {
      origin: { latitude: origin.latitude, longitude: origin.longitude },
      destination: stopWaypoint(anchor, trip.city),
    }, controller.signal);
    if (!controller.signal.aborted && revision === baseRevision
      && matchesOrigin(origin, currentPosition)) {
      anchorRoute = { ...result, id: anchor.id, revision, origin, position: origin, receivedAt: performance.now() };
      markSuccess();
      anchorFeedback = '';
      checkRisk();
      chat.refreshContext();
    }
  } catch (error) {
    if (!controller.signal.aborted && revision === baseRevision) {
      anchorFeedback = 'Walking time to ' + anchor.title + ' is unavailable. Check Google Maps for directions.';
    }
  } finally {
    clearTimeout(timeout);
    anchorController = null;
    if (controller.signal.aborted && revision === baseRevision) anchorFeedback = '';
    refreshToday();
  }
  return true;
}

async function checkLocationRoute() {
  if (!trip || !['today', 'chat'].includes(view) || document.hidden) return;
  if (view === 'chat') {
    if (currentPosition && !chat.isBusy()) await checkAnchorRoute(currentPosition);
    return;
  }
  const day = todayActivities(trip);
  const { current, next } = day;
  if (next) {
    const points = [current, next].filter(stop => stop && !stopWaypoint(stop)).map(lookupTodayPoint);
    const context = todayRouteContext(day);
    const recent = routeBatch?.key === context.key && performance.now() - routeBatch.receivedAt < 5 * 60_000;
    if (!routeBusy && !recent && context.origin && context.destination && !points.some(lookup => lookup.point === undefined)) {
      if (context.fromStop) {
        if (scheduleRouteAttempt?.key !== context.key || performance.now() - scheduleRouteAttempt.at >= 60_000) {
          scheduleRouteAttempt = { key: context.key, at: performance.now() };
          void requestRoute(context);
        }
      } else {
        const markSuccess = routeGate.claim(context.key, context.position);
        if (markSuccess) {
          await requestRoute(context, markSuccess);
          return;
        }
      }
    }
  }
  if (currentPosition) await checkAnchorRoute(currentPosition);
}

async function requestRoute(context, markSuccess) {
  const { next, fromStop, position, origin, destination, key } = context;
  const controller = new AbortController();
  routeController = controller;
  routeRequestFromStop = fromStop;
  const stillCurrent = () => key === todayRouteContext()?.key && (fromStop || matchesOrigin(position, currentPosition));
  const waypoint = point => point.latitude === undefined ? point : { latitude: point.latitude, longitude: point.longitude };
  const timeout = setTimeout(() => controller.abort(), 30_000);
  routeBusy = true;
  routeFeedback = 'Checking all route times with Google Maps…';
  refreshToday();
  try {
    const result = await post('/api/routes', {
      origin: waypoint(origin),
      destination: waypoint(destination),
      departureTime: new Date().toISOString(),
    }, controller.signal);
    if (controller.signal.aborted || !stillCurrent()) return;
    // Provider timestamps use server time. Measure local freshness by elapsed time.
    const evidence = { revision, id: next.id, key, position, receivedAt: performance.now() };
    routes.clear();
    for (const [mode, route] of Object.entries(result.routes)) routes.set(mode, { ...route, ...evidence });
    routeBatch = evidence;
    const { local } = todayActivities(trip);
    if (position && replanContext(tripDay(trip, local.date), local)?.anchor.id === next.id) {
      const walking = routes.get('walking');
      anchorRoute = walking ? { ...walking, origin: position } : null;
      anchorFeedback = walking ? '' : 'Walking time to ' + next.title + ' is unavailable for Detour’s departure check.';
      if (walking) checkRisk();
    }
    markSuccess?.();
    routeFeedback = '';
  } catch (error) {
    if (!controller.signal.aborted && stillCurrent()) {
      routeFeedback = error.name === 'AbortError' ? 'Route check stopped or timed out.'
        : error.message || 'Route times are unavailable.';
    }
  } finally {
    clearTimeout(timeout);
    routeController = null;
    routeRequestFromStop = null;
    routeBusy = false;
    refreshToday();
  }
}

nav.addEventListener('click', event => {
  const nextView = event.target.closest('[data-view]')?.dataset.view;
  if (nextView) show(nextView);
});

app.addEventListener('submit', event => {
  event.preventDefault();
  if (event.target.id === 'import-form') void importSubmit(event.target);
  if (event.target.id === 'editor') saveEditor(event.target);
  if (event.target.id === 'document-import') void documents.importFiles(event.target, event.submitter?.value === 'sample');
  if (event.target.id === 'document-links') documents.confirm(event.target);
  if (event.target.id === 'add-day') {
    const date = event.target.elements.date.value;
    if (!validDate(date)) return;
    if (!tripDates(trip).includes(date)) {
      undo = null;
      saveTrip({ ...trip, dates: [...tripDates(trip), date] });
    }
    selectDate(date);
    event.target.reset();
    event.target.closest('details').open = false;
    render();
    app.querySelector('[data-plan-date="' + date + '"]')?.focus();
    announce('Showing plans for ' + displayDate(date) + '.');
  }
  if (event.target.id === 'chat-form') void chat.submit(event.target);
  if (event.target.id === 'chat-preferences') {
    const preferences = event.target.elements.preferences.value.trim();
    if (preferences !== (trip.preferences ?? '')) {
      undo = null;
      saveTrip({ ...trip, preferences });
      chat.refresh();
    }
    announce('Trip preferences saved.');
  }
});

app.addEventListener('error', event => {
  const img = event.target;
  if (!(img instanceof HTMLImageElement)) return;
  const art = img.closest('.place-art[data-fallback-icon]');
  if (art) art.innerHTML = icon(art.dataset.fallbackIcon || 'pin');
}, true);

app.addEventListener('change', event => {
  if (event.target.id === 'chat-audio-file') {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) chat.submitAudioFile(file);
  }
});

app.addEventListener('input', event => {
  if (event.target.matches('#document-links select')) documents.choose(event.target);
  if (event.target.matches('#chat-form textarea')) chat.draft(event.target.value);
  const editor = event.target.closest('#editor');
  const activity = event.target.closest('.activity-editor');
  if (activity) {
    const values = Object.fromEntries([...activity.querySelectorAll('input,select')].map(input => [input.name, input.value]));
    const stop = { ...activityFromImport(values), done: activity.querySelector('[name=done]').checked };
    const input = activity.querySelector('[name=place]');
    const match = selectedPlace(input);
    const original = draft.activities.find(entry => entry.id === activity.dataset.id);
    if (match) Object.assign(stop, { place: match.address, placeAttributions: match.attributions });
    else if (!input.dataset.manualPlaceEdit && input.value === original?.place) {
      Object.assign(stop, { place: original.place, placeAttributions: original.placeAttributions });
    }
    if (event.target === input) {
      activity.querySelector('.place-source').innerHTML = match ? placeAttribution(match.attributions) : '';
    }
    const summary = activity.querySelector('summary');
    summary.classList.toggle('fixed', stop.scheduling === 'fixed');
    summary.innerHTML = activityBody(stop, { city: editor.elements.city.value, affordance: 'edit' })
      + (validDate(values.stopDate) ? '<small class="hint stop-date">' + displayDate(values.stopDate) + '</small>' : '');
  }
  const tripSummary = event.target.closest('.trip-summary')?.querySelector('summary');
  if (tripSummary) {
    const { city, date, timezone } = editor.elements;
    tripSummary.querySelector('strong').textContent = city.value || 'Trip details';
    tripSummary.querySelector('small').textContent = tripSummaryDate(date.value, timezone.value);
  }
  const invalid = editor?.querySelector('[aria-invalid=true]');
  if (!invalid) return;
  invalid.removeAttribute('aria-invalid');
  invalid.removeAttribute('aria-describedby');
  const feedback = editor.querySelector('#editor-feedback');
  feedback.textContent = '';
  editor.append(feedback);
});

app.addEventListener('click', event => {
  const mapSummary = event.target.closest('[data-today-map] > summary');
  if (mapSummary) {
    event.preventDefault();
    const details = mapSummary.parentElement;
    openTodayMapId = details.open ? null : details.dataset.todayMap;
    for (const preview of app.querySelectorAll('[data-today-map]')) preview.open = preview.dataset.todayMap === openTodayMapId;
    syncTodayMap();
    return;
  }
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.documentAction) { documents.action(button); return; }
  if (button.dataset.chatAction) { chat.action(button); return; }
  if (button.dataset.planDate) { selectDate(button.dataset.planDate); render(); return; }
  if (button.dataset.plansMode) { plansMode = button.dataset.plansMode; render(); return; }
  if (button.dataset.mapStop) { highlightMapStop(button.dataset.mapStop); return; }
  if (button.dataset.editStop) {
    editDay(button.dataset.editStop);
    return;
  }
  if (button.dataset.mode && Object.hasOwn(travelModes, button.dataset.mode)) {
    const { mode } = button.dataset;
    const context = todayRouteContext();
    if (!freshRoute(context, mode)) return;
    routeSelection = { key: context.key, mode };
    refreshToday();
    app.querySelector('[data-mode="' + mode + '"]')?.focus();
    return;
  }
  if (button.dataset.remove !== undefined || button.dataset.action === 'add') {
    readEditor();
    if (button.dataset.remove !== undefined) draft.activities.splice(Number(button.dataset.remove), 1);
    else {
      const stop = view === 'edit' ? { ...blank(), date: selectedDate } : blank();
      draft.activities.push(stop);
      openStopId = stop.id;
    }
    if (button.dataset.remove !== undefined) {
      openStopId = undefined;
      singleStopEdit = false;
    }
    render();
    if (button.dataset.action === 'add') app.querySelector('.activity-editor[open] [name=title]')?.focus();
    else app.querySelector('[data-action=add]')?.focus();
    return;
  }
  switch (button.dataset.action) {
    case 'today': show('today'); break;
    case 'chat': show('chat'); break;
    case 'show-replan':
      shownProposalKey = currentRisk()?.key;
      refreshToday();
      app.querySelector('#replan-suggestion')?.focus();
      break;
    case 'close-replan':
      shownProposalKey = undefined;
      refreshToday();
      app.querySelector('[data-action=show-replan]')?.focus();
      break;
    case 'approve': void approveChange(); break;
    case 'retry-replan': checkRisk(true); break;
    case 'dismiss': {
      const risk = currentRisk();
      if (!risk) break;
      rememberDismissal(risk.key);
      research?.controller?.abort();
      research = null;
      refreshToday();
      announce('Detour alert dismissed.');
      break;
    }
    case 'undo': {
      if (!undo) break;
      const { trip: original, anchorId, moveId } = undo;
      undo = null;
      saveTrip(original);
      if (anchorId) rememberDismissal(JSON.stringify([revision, anchorId, moveId]));
      show(view);
      announce('Previous schedule restored.');
      break;
    }
    case 'manual': startReview(); break;
    case 'cancel': show(trip ? 'plans' : 'import'); break;
    case 'plans': show('plans'); break;
    case 'documents': show('documents'); break;
    case 'replace': show('import'); break;
    case 'edit': editDay(); break;
  }
});

function tick() {
  if (dtPreview || !trip || document.hidden || !['today', 'chat'].includes(view)) return;
  if (view === 'chat') chat.refreshContext();
  checkRisk();
  if (view === 'today' && !routeBusy && !app.contains(document.activeElement)) render();
  else syncCompanion();
  void checkLocationRoute();
}
let clockInterval = setInterval(tick, 60_000);
window.addEventListener('pagehide', event => {
  clearInterval(clockInterval);
  routeController?.abort();
  anchorController?.abort();
  research?.controller?.abort();
  chat.pause();
  if (!event.persisted) locationMonitor.dispose();
});
window.addEventListener('pageshow', () => {
  clearInterval(clockInterval);
  clockInterval = setInterval(tick, 60_000);
  tick();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    routeController?.abort();
    anchorController?.abort();
    research?.controller?.abort();
    chat.pause();
  } else tick();
});
function previewDT() {
  app.innerHTML = `${pageHeading('Preview DT animations', 'Choose a pose to play its animation.', { avatar: false })}
    <section class="card stack dt-preview">
      <div id="dt-preview-stage"></div>
      <div class="actions" role="group" aria-label="DT animations">
        ${DT_STATES.map(state => `<button type="button" class="secondary" data-dt-state="${state}"
          aria-pressed="${state === 'idle'}">${state[0].toUpperCase() + state.slice(1)}</button>`).join('')}
      </div>
    </section>
    <p><a href="/">Back to Detour</a></p>`;
  const buttons = app.querySelectorAll('[data-dt-state]');
  const mascot = createDTMascot(app.querySelector('#dt-preview-stage'), {
    size: 128,
    assetBase: '/assets/dt',
    onStateChange({ state }) {
      for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.dtState === state));
    },
  });
  for (const button of buttons) button.addEventListener('click', () => mascot.setState(button.dataset.dtState));
}

if (dtPreview) {
  previewDT();
} else {
  if (demo || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    const previewLink = document.createElement('a');
    previewLink.href = '/?dt-preview=1';
    previewLink.textContent = 'Preview DT animations';
    document.querySelector('footer').append(' · ', previewLink);
  }
  render();
  startLocationOnToday();
}
