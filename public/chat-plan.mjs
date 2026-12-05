import { validPhotoName, validPlaceId } from './trip.mjs';
import { minutes, protectedStop, walkingMinutes } from './replan.mjs';

const byStart = (a, b) => a.start.localeCompare(b.start);
const edge = (from, to) => JSON.stringify([from, to]);

export function prepareChatPlan(trip, local, proposal) {
  const invalid = error => ({ error });
  if (proposal?.baseRevision !== trip.revision) return invalid('Your plans changed. Ask Detour for an updated proposal.');
  const today = local.date === trip.date;
  const time = today ? local.time : '00:00';
  const now = minutes(time);
  if (local.date > trip.date || !Number.isFinite(minutes(local.time))) return invalid('Schedule changes are available for today and future dates.');
  if (proposal.date && proposal.date !== trip.date) return invalid('The proposal belongs to another itinerary date.');
  const changes = proposal.changes;
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > 2) return invalid('The proposal has an unsupported set of changes.');
  const activities = trip.activities.slice();
  const changed = new Set();
  for (const change of changes) {
    const { id, kind, start, end } = change ?? {};
    if (changed.has(id) || !(minutes(start) >= now && minutes(end) > minutes(start))) {
      return invalid('The proposal has duplicate or invalid times, or starts in the past.');
    }
    changed.add(id);
    const index = activities.findIndex(stop => stop.id === id);
    if (kind === 'add' && index === -1 && activities.length < 20 && validPlaceId(change.placeId)
      && typeof change.title === 'string' && change.title.trim() && change.title.length <= 120
      && typeof id === 'string' && id.startsWith('detour-')) {
      activities.push({ id, title: change.title, place: '', placeId: change.placeId, start, end,
        scheduling: 'flexible', booking: 'unknown', done: false,
        ...(validPhotoName(change.photoName) ? { photoName: change.photoName } : {}) });
    } else if (kind === 'reschedule' && index !== -1) {
      const stop = activities[index];
      if (stop.done || protectedStop(stop) || stop.scheduling !== 'flexible' || minutes(stop.end) <= now
        || minutes(end) - minutes(start) !== minutes(stop.end) - minutes(stop.start)) {
        return invalid('The proposal cannot move a protected, completed, or unconfirmed stop or change its duration.');
      }
      activities[index] = { ...stop, start, end };
    } else return invalid('The proposal contains an unsupported change.');
  }

  const remaining = items => items.filter(stop => !stop.done && (!stop.end || stop.end > time)).sort(byStart);
  const schedule = remaining(activities);
  if (!schedule.every((stop, index) => Number.isFinite(minutes(stop.start)) && minutes(stop.end) > minutes(stop.start)
    && (index === 0 || schedule[index - 1].end <= stop.start))) {
    return invalid('The schedule has overlapping activities or missing times. Review Plans and ask Detour again.');
  }
  const previous = remaining(trip.activities);
  const previousEdges = new Set(previous.slice(1).map((stop, index) => edge(previous[index].id, stop.id)));
  const legs = [];
  for (let index = 0; index < schedule.length; index++) {
    const stop = schedule[index];
    const before = schedule[index - 1];
    if (!before && today && stop.start >= time) {
      legs.push({ from: 'current', to: 'activity:' + stop.id, gap: minutes(stop.start) - now });
    } else if (before && (changed.has(before.id) || changed.has(stop.id) || !previousEdges.has(edge(before.id, stop.id)))) {
      legs.push({ from: 'activity:' + before.id, to: 'activity:' + stop.id, gap: minutes(stop.start) - minutes(before.end) });
    }
  }
  return { activities: activities.sort(byStart), legs: legs.map(leg => ({ ...leg, id: edge(leg.from, leg.to) })) };
}

export function chatRoutesFit(plan, evidence) {
  return !plan.error && plan.legs.every(leg => leg.gap >= walkingMinutes(evidence?.find(item => item.id === leg.id)));
}
