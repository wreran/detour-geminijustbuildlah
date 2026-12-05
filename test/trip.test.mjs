import test from 'node:test';
import assert from 'node:assert/strict';
import { chronological, replaceTripDay, scheduleConflicts, todayActivities, tripDates, tripDay } from '../public/trip.mjs';
import { prepareChatPlan } from '../public/chat-plan.mjs';

const stop = (id, date, start, end) => ({ id, date, title: id, start, end, scheduling: 'flexible' });

test('saved single-day stops migrate into dated views and a day update preserves other dates', () => {
  const first = { ...stop('Museum', undefined, '14:00', '15:30') };
  const next = stop('Garden', '2026-12-06', '10:00', '11:00');
  const trip = { date: '2026-12-05', dates: ['2026-12-07', '2026-12-08'], timezone: 'Asia/Singapore', activities: [first, next] };
  assert.deepEqual(tripDates(trip), ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']);
  assert.deepEqual(todayActivities(trip, new Date('2026-12-04T23:00:00Z')).activities, [first]);
  assert.deepEqual(todayActivities(trip, new Date('2026-12-05T16:00:00Z')).activities, [next]);
  assert.deepEqual(todayActivities(trip, new Date('2026-12-06T16:00:00Z')).activities, []);
  const updated = replaceTripDay(trip, '2026-12-06', [{ ...next, start: '11:00', end: '12:00' }]);
  assert.deepEqual(tripDay(updated, trip.date).activities, [first]);
  assert.equal(tripDay(updated, next.date).activities[0].start, '11:00');
  assert.deepEqual(tripDates(updated), tripDates(trip));
});

test('schedule flags nested overlaps and short walking gaps without changing stops', () => {
  const stops = chronological([
    stop('ArtScience Museum', undefined, '14:00', '15:30'),
    stop('Google Singapore', undefined, '15:17', '15:20'),
    stop('Next stop', undefined, '15:24', '15:28'),
  ]);
  const legs = [{ seconds: 240 }, { seconds: 241 }];
  assert.deepEqual(scheduleConflicts(stops, legs).map(({ from, to, kind }) => [from.title, to.title, kind]), [
    ['ArtScience Museum', 'Google Singapore', 'overlap'],
    ['ArtScience Museum', 'Next stop', 'overlap'],
    ['Google Singapore', 'Next stop', 'travel'],
  ]);
  assert.equal(stops[1].start, '15:17');
  assert.equal(scheduleConflicts(stops, []).some(conflict => conflict.kind === 'travel'), false);
});

test('a future-day AI proposal checks the dated itinerary without a route from current GPS', () => {
  const date = '2026-12-06';
  const trip = { date, revision: 1, activities: [stop('Cafe', date, '10:00', '10:30'), stop('Park', date, '11:00', '11:30')] };
  const local = { date: '2026-12-05', time: '17:00' };
  const proposal = { date, baseRevision: 1, changes: [{ kind: 'reschedule', id: 'Cafe', start: '09:00', end: '09:30' }] };
  const plan = prepareChatPlan(trip, local, proposal);
  assert.equal(plan.activities[0].start, '09:00');
  assert.deepEqual(plan.legs.map(({ from, to }) => [from, to]), [['activity:Cafe', 'activity:Park']]);
  assert.match(prepareChatPlan(trip, local, { ...proposal, date: local.date }).error, /another itinerary date/);
});
