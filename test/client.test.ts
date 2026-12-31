import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { IntervalsClient } from '../src/api.js';
import { ActivitySchema, ActivitySummarySchema } from '../src/schemas.js';
import { API_KEY, ATHLETE_ID, FakeIntervalsApi } from './fake-api.js';

describe('IntervalsClient', () => {
  let api: FakeIntervalsApi;
  let client: IntervalsClient;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-01T12:30:00Z') });
    api = new FakeIntervalsApi();
    api.install();
    client = new IntervalsClient(ATHLETE_ID, API_KEY);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('Safety Guards (Past Events)', () => {
    const past = '2026-06-29T09:00:00';
    const future = '2026-07-03T09:00:00';

    it('should throw error when creating an event in the past', async () => {
      await expect(
        client.createEvent({ start_date_local: past, name: 'Past Workout' }),
      ).rejects.toThrow('Cannot create events in the past');
      expect(api.events.size).toBe(0);
    });

    it('should create an event in the future', async () => {
      const event = { start_date_local: future, name: 'Future Workout' };
      const result = await client.createEvent(event);
      expect(result).toMatchObject(event);
      expect([...api.events.values()]).toEqual([{ ...event, id: result.id }]);
    });

    it('should throw error when updating a past event', async () => {
      const event = { id: 1, start_date_local: past, name: 'Old Workout' };
      api.events.set(1, event);
      await expect(client.updateEvent(1, { name: 'New Name' })).rejects.toThrow(
        'Cannot modify past events',
      );
      expect(api.events.get(1)).toEqual(event);
    });

    it('should update only the given fields of a future event', async () => {
      api.events.set(2, { id: 2, start_date_local: future, name: 'Old Name' });
      const result = await client.updateEvent(2, { name: 'Updated Name' });
      const expected = { id: 2, start_date_local: future, name: 'Updated Name' };
      expect(result).toEqual(expected);
      expect(api.events.get(2)).toEqual(expected);
    });

    it('should throw error when deleting a past event', async () => {
      api.events.set(1, { id: 1, start_date_local: past });
      await expect(client.deleteEvent(1)).rejects.toThrow('Cannot delete past events');
      expect(api.events.has(1)).toBe(true);
    });

    it('should delete a future event', async () => {
      api.events.set(2, { id: 2, start_date_local: future });
      await expect(client.deleteEvent(2)).resolves.toEqual({ success: true, id: 2 });
      expect(api.events.size).toBe(0);
    });
  });

  // The clock is 12:30 UTC, so 06:00 has passed for a host in UTC or east of it,
  // but not for an athlete in Los Angeles, where it is 05:30.
  describe('Athlete time zone', () => {
    const laterToday = '2026-07-01T06:00:00';

    it('should accept events later the same day for the athlete', async () => {
      api.timezone = 'America/Los_Angeles';
      const { id } = await client.createEvent({ start_date_local: laterToday });
      await client.updateEvent(id!, { name: 'x' });
      await client.deleteEvent(id!);
      expect(api.events.size).toBe(0);
    });

    it.each([
      ['America/Los_Angeles', '2026-07-01T05:00:00'],
      ['America/Los_Angeles', '2026-06-30T00:00:00'],
      // Already July 2 for the athlete
      ['Pacific/Kiritimati', '2026-07-01T00:00:00'],
      [null, '2026-06-30T00:00:00'],
      [null, '2026-06-30T09:00:00'],
    ])('should reject events that have passed (%s)', async (timezone, start_date_local) => {
      api.timezone = timezone;
      api.events.set(1, { id: 1, start_date_local });
      await expect(client.createEvent({ start_date_local })).rejects.toThrow('past');
      await expect(client.updateEvent(1, { name: 'x' })).rejects.toThrow('past');
      await expect(client.deleteEvent(1)).rejects.toThrow('past');
      expect([...api.events.values()]).toEqual([{ id: 1, start_date_local }]);
    });

    it.each(['Europe/Vienna', 'America/Los_Angeles', null])(
      "should accept today's events without a time of day (%s)",
      async (timezone) => {
        api.timezone = timezone;
        const { id } = await client.createEvent({ start_date_local: '2026-07-01T00:00:00' });
        await client.updateEvent(id!, { name: 'Shorter' });
        expect(api.events.get(id!)).toMatchObject({ name: 'Shorter' });
        await client.deleteEvent(id!);
        expect(api.events.size).toBe(0);
      },
    );

    it('should not need the athlete profile for events that are clearly ahead', async () => {
      api.timezone = null;
      const { id } = await client.createEvent({ start_date_local: '2026-07-03T09:00:00' });
      await client.updateEvent(id!, { start_date_local: '2026-07-01T00:00:00' });
      expect(api.events.get(id!)).toMatchObject({ start_date_local: '2026-07-01T00:00:00' });
    });
  });

  describe('Requests', () => {
    it('should report the HTTP status and API message when a request is rejected', async () => {
      const unauthorized = new IntervalsClient(ATHLETE_ID, 'wrong-key');
      await expect(unauthorized.getAthleteProfile()).rejects.toThrow(
        'Intervals.icu API Error: 401 - Invalid credentials',
      );
    });

    it('should treat an activity ID as one path segment', async () => {
      await expect(client.getActivity(`../athlete/${ATHLETE_ID}`)).rejects.toThrow('404');
      api.activities = [{ id: 'a/b', start_date_local: '2023-01-01T10:00:00' }];
      await expect(client.getActivity('a/b')).resolves.toMatchObject({ id: 'a/b' });
    });

    it('should not create an event twice when a call is repeated with its key', async () => {
      const event = { start_date_local: '2026-07-03T09:00:00', name: 'Ride' };
      const first = await client.createEvent({ ...event, idempotency_key: 'k' });
      const again = await client.createEvent({ ...event, idempotency_key: 'k' });
      expect(again.id).toBe(first.id);
      expect(api.events.size).toBe(1);
      // Without a key or on another day it is a new event
      await client.createEvent(event);
      await client.createEvent({
        ...event,
        start_date_local: '2026-07-04T09:00:00',
        idempotency_key: 'k',
      });
      expect(api.events.size).toBe(3);
    });

    it('should give up when there is no answer and say that a write may be saved', async () => {
      vi.useFakeTimers({ now: new Date('2026-07-01T12:30:00Z') });
      api.stalled = true;
      const read = expect(client.getWorkouts()).rejects.toThrow(/No answer within 60 seconds\.$/);
      const write = expect(client.createWorkout({ name: 'x' })).rejects.toThrow(
        'may have been saved',
      );
      await vi.advanceTimersByTimeAsync(60_000);
      await Promise.all([read, write]);
    });

    it('should create a workout in the library', async () => {
      const workout = { name: 'Intervals', description: '- 15m Z2', type: 'Ride' };
      await expect(client.createWorkout(workout)).resolves.toMatchObject(workout);
      await expect(client.getWorkouts()).resolves.toMatchObject([workout]);
    });

    it('should return wellness and events within the date range', async () => {
      api.wellness = [{ id: '2026-06-01' }, { id: '2026-06-15' }];
      api.events.set(1, { id: 1, start_date_local: '2026-06-15T00:00:00' });
      api.events.set(2, { id: 2, start_date_local: '2026-07-15T00:00:00' });
      const wellness = await client.getWellness('2026-06-10', '2026-06-30');
      const events = await client.getEvents('2026-06-10', '2026-06-30');
      expect(wellness.map((w) => w.id)).toEqual(['2026-06-15']);
      expect(events.map((e) => e.id)).toEqual([1]);
    });
  });

  describe('Zod Validation Integration', () => {
    it('should return a valid activity', async () => {
      const activity = {
        id: 'act1',
        start_date_local: '2023-01-01T10:00:00',
        type: 'Ride',
        moving_time: 3600,
      };
      api.activities = [activity];
      await expect(client.getActivity('act1')).resolves.toEqual(activity);
    });

    it('should throw error on invalid data shape', async () => {
      api.activities = [{ id: 'act2', moving_time: 'not a number' }];
      await expect(client.getActivity('act2')).rejects.toThrow('start_date_local');
    });

    it('should keep measurements and drop internal fields in the activity details', () => {
      const measured = {
        id: 'act1',
        start_date_local: '2023-01-01T10:00:00',
        icu_training_load: 99,
        avg_lr_balance: 49.5,
        average_stance_time: 240,
      };
      const parsed = ActivitySchema.parse({ ...measured, skyline_chart_bytes: 'abc' });
      expect(parsed).toEqual(measured);
    });

    it('should say why the data of an activity is withheld', async () => {
      const stub = {
        id: 'act1',
        start_date_local: '2023-01-01T10:00:00',
        source: 'STRAVA',
        _note: 'STRAVA activities are not available via the API',
      };
      api.activities = [stub];
      await expect(client.getActivity('act1')).resolves.toEqual(stub);
      await expect(client.getActivitiesSummary('2023-01-01', '2023-01-31')).resolves.toEqual([
        stub,
      ]);
    });

    it('should return only summary fields from ActivitySummarySchema', () => {
      const fullActivity = {
        id: 'act1',
        start_date_local: '2023-01-01T10:00:00',
        name: 'Morning Ride',
        type: 'Ride',
        distance: 50000,
        moving_time: 3600,
        elapsed_time: 4000,
        total_elevation_gain: 500,
        average_heartrate: 145,
        max_heartrate: 175,
        average_speed: 7.5,
        icu_training_load: 88,
        icu_atl: 55.2,
        icu_ctl: 42.1,
        calories: 900,
        commute: false,
        paired_event_id: 123,
        source: 'STRAVA',
        // These should be stripped:
        average_watts: 200,
        description: 'Long ride',
        icu_zone_times: [],
        skyline_chart_bytes: 'abc',
      };
      const parsed = ActivitySummarySchema.parse(fullActivity);
      expect(parsed).toEqual({
        id: 'act1',
        start_date_local: '2023-01-01T10:00:00',
        name: 'Morning Ride',
        type: 'Ride',
        distance: 50000,
        moving_time: 3600,
        elapsed_time: 4000,
        total_elevation_gain: 500,
        average_heartrate: 145,
        max_heartrate: 175,
        average_speed: 7.5,
        icu_training_load: 88,
        icu_atl: 55.2,
        icu_ctl: 42.1,
        calories: 900,
        commute: false,
        paired_event_id: 123,
        source: 'STRAVA',
      });
      expect(parsed).not.toHaveProperty('average_watts');
      expect(parsed).not.toHaveProperty('description');
      expect(parsed).not.toHaveProperty('skyline_chart_bytes');
    });

    it('should return summaries within the date range', async () => {
      const activity = { type: 'Ride', icu_training_load: 88, source: 'STRAVA' };
      api.activities = [
        { ...activity, id: 'before', start_date_local: '2022-12-31T10:00:00' },
        {
          ...activity,
          id: 'act1',
          start_date_local: '2023-01-01T10:00:00',
          average_watts: 200,
          skyline_chart_bytes: 'abc',
        },
      ];
      await expect(client.getActivitiesSummary('2023-01-01', '2023-01-31')).resolves.toEqual([
        { ...activity, id: 'act1', start_date_local: '2023-01-01T10:00:00' },
      ]);
    });
  });
});
