import { leaveBy, stopWaypoint } from './trip.mjs';

export const minutes = time => {
  if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
};
export const protectedStop = stop => stop.scheduling === 'fixed' || stop.booking === 'confirmed';
const byStart = (a, b) => a.start.localeCompare(b.start);
const finished = (stop, now) => stop.done || (stop.end && stop.end <= now);

export function walkingMinutes(leg) {
  if (leg?.source === 'same-place' && leg.seconds === 0) return 0;
  return leg?.source === 'google-maps' && Number.isFinite(leg.seconds) && leg.seconds >= 0
    ? Math.ceil(leg.seconds / 60) + 10 : NaN;
}

// Use a single bounded move: the one flexible stop before a commitment goes
// into the gap immediately after it. The complete original duration is kept.
export function replanContext(trip, local) {
  if (local.date !== trip.date || !Number.isFinite(minutes(local.time))) return null;
  const stops = trip.activities.filter(stop => !stop.done);
  const anchor = stops.filter(stop => protectedStop(stop) && stop.start && stop.start >= local.time).sort(byStart)[0];
  if (!stopWaypoint(anchor)) return null;
  const before = stops.filter(stop => stop !== anchor && stop.start && stop.start < anchor.start);
  const remaining = before.filter(stop => !finished(stop, local.time));
  const move = (remaining.length < 2 ? remaining[0] : null) ??
    (remaining.length === 0 ? before.sort(byStart).at(-1) : null);
  const following = stops.filter(stop => stop !== anchor && stop.start >= anchor.start).sort(byStart)[0];
  const complete = stops.every(stop => finished(stop, local.time) || (stop.start && stop.end > stop.start));
  const eligible = move?.scheduling === 'flexible' && !protectedStop(move) && stopWaypoint(move)
    && move.start < move.end && complete && anchor.end > anchor.start && (!following || stopWaypoint(following));
  return { anchor, move: eligible ? move : null, following, before };
}

export function routeLegs(context, origin) {
  const { anchor, move, following } = context;
  const legs = [
    { id: 'to-commitment', from: origin, to: stopWaypoint(anchor), label: 'Starting point to ' + anchor.title },
    { id: 'after-commitment', from: stopWaypoint(anchor), to: stopWaypoint(move), label: anchor.title + ' to ' + move.title },
  ];
  if (following) legs.push({ id: 'to-following-stop', from: stopWaypoint(move), to: stopWaypoint(following),
    label: move.title + ' to ' + following.title });
  return legs;
}

export function detectRisk(trip, local, route) {
  const context = replanContext(trip, local);
  if (!context || route?.id !== context.anchor.id) return null;
  const deadline = leaveBy(context.anchor.start, route.seconds);
  if (!deadline) return null;
  const late = deadline.daysEarlier > 0 || local.time > deadline.time;
  const conflict = minutes(deadline.time) - minutes(local.time) <= 30
    && context.before.some(stop => stop.end > deadline.time);
  if (!late && !conflict && local.time !== deadline.time) return null;
  return { ...context, deadline, late, key: JSON.stringify([trip.revision, context.anchor.id, context.move?.id]) };
}

export function validateProposal(trip, local, context, proposal, evidence) {
  const { move, anchor, following } = context ?? {};
  if (!move || proposal?.baseRevision !== trip.revision || proposal.activityId !== move.id
    || proposal.anchorId !== anchor.id) return false;
  const start = minutes(proposal.start);
  const end = minutes(proposal.end);
  if (!(end - start === minutes(move.end) - minutes(move.start) && start >= minutes(anchor.end))) return false;
  const travel = id => walkingMinutes(evidence?.find(item => item.id === id));
  if (!(minutes(local.time) + travel('to-commitment') <= minutes(anchor.start))
    || !(minutes(anchor.end) + travel('after-commitment') <= start)
    || (following && !(end + travel('to-following-stop') <= minutes(following.start)))) return false;
  const schedule = trip.activities.filter(stop => stop.id === move.id || !finished(stop, local.time))
    .map(stop => stop.id === move.id ? { ...stop, start: proposal.start, end: proposal.end } : stop)
    .sort(byStart);
  return schedule.every((stop, index) => stop.start && stop.end > stop.start
    && (index === 0 || schedule[index - 1].end <= stop.start));
}
