export const schedulingOptions = { unknown: 'Unknown', fixed: 'Fixed commitment', flexible: 'Flexible' };
export const bookingOptions = { unknown: 'Unknown', confirmed: 'Confirmed', 'needs-booking': 'Needs booking', 'not-required': 'Not required' };
export const travelModes = {
  driving: { label: 'Drive', api: 'DRIVE' },
  'two-wheeler': { label: 'Motorbike', api: 'TWO_WHEELER', beta: true },
  transit: { label: 'Transit', api: 'TRANSIT' },
  walking: { label: 'Walk', api: 'WALK', beta: true },
  bicycling: { label: 'Bike', api: 'BICYCLE', beta: true },
};

const clip = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';
const time = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : '';
const option = (choices, value) => Object.hasOwn(choices, value) ? value : 'unknown';

export function activityFromImport(activity) {
  return {
    ...(validDate(activity?.date) ? { date: activity.date } : {}),
    title: clip(activity?.title, 120),
    place: clip(activity?.place, 120),
    start: time(activity?.start),
    end: time(activity?.end),
    scheduling: option(schedulingOptions, activity?.scheduling),
    booking: option(bookingOptions, activity?.booking),
    ...(validPhotoName(activity?.photoName) ? { photoName: activity.photoName } : {}),
  };
}

export function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function tripDates(trip) {
  return [...new Set([trip.date, ...(trip.dates ?? []), ...trip.activities.map(stop => stop.date)].filter(validDate))].sort();
}

export function tripDay(trip, date) {
  const { dates, ...details } = trip;
  return { ...details, date, activities: trip.activities.filter(stop => (stop.date || trip.date) === date) };
}

export function replaceTripDay(trip, date, activities) {
  return { ...trip, activities: [...trip.activities.filter(stop => (stop.date || trip.date) !== date),
    ...activities.map(stop => ({ ...stop, date }))] };
}

export function chronological(activities) {
  return [...activities].sort((a, b) => (a.date || '').localeCompare(b.date || '')
    || (a.start || '24:00').localeCompare(b.start || '24:00'));
}

export function scheduleConflicts(stops, legs = []) {
  const conflicts = [];
  for (const [index, stop] of stops.entries()) {
    if (stop.done || !stop.start || !stop.end) continue;
    for (const next of stops.slice(index + 1)) {
      if (next.start && next.start >= stop.end) break;
      if (!next.done && next.start && next.end > stop.start) conflicts.push({ from: stop, to: next, kind: 'overlap' });
    }
    const next = stops[index + 1];
    const leg = legs[index];
    if (!next?.done && next?.start && next.start >= stop.end && leg?.seconds > 0) {
      const gap = Date.parse('2000-01-01T' + next.start + 'Z') - Date.parse('2000-01-01T' + stop.end + 'Z');
      if (leg.seconds * 1000 > gap) conflicts.push({ from: stop, to: next, kind: 'travel', seconds: leg.seconds });
    }
  }
  return conflicts;
}

export function clock(timezone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return {
    date: [values.year, values.month, values.day].join('-'),
    time: values.hour + ':' + values.minute,
  };
}

export function validTimezone(value) {
  if (!value) return false;
  try {
    clock(value);
    return true;
  } catch {
    return false;
  }
}

export function todayActivities(trip, now = new Date()) {
  const local = clock(trip.timezone, now);
  const activities = tripDay(trip, local.date).activities;
  const scheduled = activities
    .filter(activity => activity.start && !activity.done)
    .sort((a, b) => a.start.localeCompare(b.start));
  const current = scheduled.find(activity => activity.start <= local.time && activity.end > local.time);
  const next = scheduled.find(activity => activity !== current && activity.start >= local.time);
  return { current, next, local, activities };
}

export function leaveBy(start, seconds, buffer = 10) {
  if (!time(start) || !Number.isFinite(seconds) || seconds < 0) return null;
  const [hours, minutes] = start.split(':').map(Number);
  const offset = hours * 60 + minutes - Math.ceil(seconds / 60) - buffer;
  const daysEarlier = Math.max(0, -Math.floor(offset / 1440));
  const minuteOfDay = ((offset % 1440) + 1440) % 1440;
  const formattedTime = [Math.floor(minuteOfDay / 60), minuteOfDay % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
  return { time: formattedTime, daysEarlier };
}

export function addressInCity(place, city) {
  return place.toLowerCase().includes(city.toLowerCase()) ? place : place + ', ' + city;
}

export const validPlaceId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,255}$/.test(id);
export const validPhotoName = name => typeof name === 'string'
  && /^places\/[A-Za-z0-9_-]{1,255}\/photos\/[A-Za-z0-9_-]{1,1024}$/.test(name);

export function stopWaypoint(stop, city) {
  if (validPlaceId(stop?.placeId)) return { placeId: stop.placeId };
  if (!stop?.place) return null;
  return city ? addressInCity(stop.place, city) : stop.place;
}
