let surface;
let mapElement;
let status;
let loaded;
let map;
let line;
let maps;
let encoding;
let currentPath;
let drawnPath;
let pointMarker;
let failed = false;
let planSurface;
let planMap;
let planMarkers = [];
let planLines = [];
let planPoints;
let planLegs;

function showError(message) {
  failed = true;
  if (status) status.textContent = message;
  if (mapElement) mapElement.hidden = true;
  if (planSurface) {
    planSurface.querySelector('.route-map-canvas').hidden = true;
    planSurface.querySelector('[role=status]').textContent = message;
  }
}

const googleMaps = () => loaded ??= loadGoogleMaps();
const mapOptions = center => ({
  center, zoom: 16, mapTypeControl: true, streetViewControl: false,
  fullscreenControl: false, gestureHandling: 'cooperative',
  mapTypeControlOptions: { mapTypeIds: ['roadmap', 'hybrid'] },
});
const routeLine = map => new maps.Polyline({ map, strokeColor: '#5642a1', strokeOpacity: 0.9, strokeWeight: 5 });

async function loadGoogleMaps() {
  const config = await fetch('/api/map-config', { signal: AbortSignal.timeout(10_000) });
  if (!config.ok) throw new Error('Map preview configuration is unavailable.');
  const { browserKey } = await config.json();
  if (!browserKey) throw new Error('Map preview is not configured.');
  const nonce = document.querySelector('script[src="/app.mjs"]')?.nonce;
  if (!nonce) throw new Error('Reload Detour to initialize the embedded map.');

  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => reject(new Error('The embedded map took too long to load.')), 15_000);
    const finish = error => {
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve();
    };
    globalThis.gm_authFailure = () => {
      const message = 'Google Maps rejected the browser key. Check the website and API restrictions.';
      showError(message);
      finish(new Error(message));
    };
    globalThis.detourMapsReady = () => finish();
    script.onerror = () => finish(new Error('The embedded map could not load.'));
    script.async = true;
    script.nonce = nonce;
    const url = new URL('https://maps.googleapis.com/maps/api/js');
    url.search = new URLSearchParams({
      key: browserKey, callback: 'detourMapsReady', loading: 'async', v: 'quarterly',
      libraries: 'geometry', auth_referrer_policy: 'origin',
    });
    script.src = url.href;
    document.head.append(script);
  });
  maps = globalThis.google.maps;
  ({ encoding } = maps.geometry);
}

function drawRoute() {
  if (!maps || failed || !surface.isConnected || !currentPath || currentPath === drawnPath) return;
  try {
    const location = typeof currentPath === 'object' ? currentPath : null;
    const points = location ? [{ lat: location.latitude, lng: location.longitude }] : encoding.decodePath(currentPath);
    if (!points.length) throw new Error();
    mapElement.hidden = false;
    if (!map) {
      map = new maps.Map(mapElement, mapOptions(points[0]));
      line = routeLine(map);
    }
    line.setPath(location ? [] : points);
    pointMarker?.setMap(null);
    if (location) pointMarker = new maps.Marker({ map, position: points[0], title: location.title });
    const bounds = new maps.LatLngBounds();
    points.forEach(point => bounds.extend(point));
    if (!bounds.getNorthEast().equals(bounds.getSouthWest())) map.fitBounds(bounds, 36);
    else { map.setCenter(points[0]); map.setZoom(16); }
    drawnPath = currentPath;
    status.textContent = '';
  } catch {
    drawnPath = null;
    status.textContent = 'Google Maps could not display this route.';
    mapElement.hidden = true;
  }
}

export function mountRouteMap(slot, routeOrPoint) {
  currentPath = routeOrPoint;
  if (!slot || !routeOrPoint) return;
  if (!surface) {
    surface = document.createElement('div');
    surface.id = 'route-map-surface';
    mapElement = document.createElement('div');
    mapElement.className = 'route-map-canvas';
    mapElement.hidden = true;
    status = document.createElement('p');
    status.className = 'hint';
    status.setAttribute('role', 'status');
    status.textContent = 'Loading Google Maps…';
    surface.append(mapElement, status);
  }
  mapElement.setAttribute('aria-label', typeof routeOrPoint === 'string' ? 'Google Maps route preview' : 'Google Maps stop location');
  if (surface.parentElement !== slot) slot.replaceChildren(surface);
  if (maps) drawRoute();
  else void googleMaps().then(drawRoute).catch(error => showError(error.message));
}

export function selectMapStop(id) {
  for (const { marker, stopId } of planMarkers) {
    const selected = stopId === id;
    marker.setZIndex(selected ? 100 : undefined);
    marker.setIcon({ path: maps.SymbolPath.CIRCLE, scale: selected ? 15 : 12,
      fillColor: selected ? '#36236d' : '#5642a1', fillOpacity: 1, strokeColor: '#fff', strokeWeight: selected ? 3 : 2 });
    if (selected) planMap.panTo(marker.getPosition());
  }
}

export function mountPlanMap(slot, evidence, stops, selectedId, onSelect) {
  if (!planSurface) {
    planSurface = document.createElement('div');
    const canvas = document.createElement('div');
    canvas.className = 'route-map-canvas';
    canvas.setAttribute('aria-label', 'Google Maps itinerary stops');
    const message = document.createElement('p');
    message.className = 'hint';
    message.setAttribute('role', 'status');
    planSurface.append(canvas, message);
  }
  slot.replaceWith(planSurface);
  const canvas = planSurface.querySelector('.route-map-canvas');
  const message = planSurface.querySelector('[role=status]');
  const paint = {};
  planSurface.paint = paint;
  if (!evidence.points.some(Boolean)) {
    canvas.hidden = true;
    message.textContent = 'No stop locations are available for this date.';
    return;
  }
  const points = evidence.points;
  const legs = evidence.legs;
  if (planPoints === points && planLegs === legs && !failed) {
    canvas.hidden = false;
    message.textContent = '';
    return;
  }
  canvas.hidden = true;
  message.textContent = 'Loading Google Maps…';
  void googleMaps().then(() => {
    if (failed || !planSurface.isConnected || planSurface.paint !== paint) return;
    const positions = points.map(point => point ? { lat: point.latitude, lng: point.longitude } : null);
    const first = positions.find(Boolean);
    canvas.hidden = false;
    planMap ??= new maps.Map(canvas, mapOptions(first));
    for (const { marker } of planMarkers) marker.setMap(null);
    for (const line of planLines) line.setMap(null);
    const bounds = new maps.LatLngBounds();
    planMarkers = positions.flatMap((position, index) => {
      if (!position) return [];
      bounds.extend(position);
      const stop = stops[index];
      const marker = new maps.Marker({
        position, map: planMap, title: (index + 1) + '. ' + stop.title,
        label: { text: String(index + 1), color: '#fff', fontWeight: '700' },
      });
      marker.addListener('click', () => onSelect(stop.id));
      return [{ marker, stopId: stop.id }];
    });
    planLines = (legs ?? []).flatMap((leg, index) => {
      if (!leg?.encodedPath || !positions[index] || !positions[index + 1]) return [];
      try {
        const points = encoding.decodePath(leg.encodedPath);
        if (!points.length) return [];
        const line = routeLine(planMap);
        line.setPath(points);
        points.forEach(point => bounds.extend(point));
        return [line];
      } catch { return []; }
    });
    if (!bounds.getNorthEast().equals(bounds.getSouthWest())) planMap.fitBounds(bounds, 36);
    else { planMap.setCenter(first); planMap.setZoom(16); }
    planPoints = points;
    planLegs = legs;
    selectMapStop(selectedId);
    message.textContent = '';
  }).catch(error => showError(error.message || 'Google Maps could not display these stops.'));
}
