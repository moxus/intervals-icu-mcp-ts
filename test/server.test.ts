import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../src/server.js';
import packageJson from '../package.json' with { type: 'json' };
import { API_KEY, ATHLETE_ID, FakeIntervalsApi } from './fake-api.js';

describe('MCP server', () => {
  let api: FakeIntervalsApi;
  let client: Client;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-01T12:30:00Z') });
    api = new FakeIntervalsApi();
    api.install();
    client = new Client({ name: 'test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await createMcpServer(ATHLETE_ID, API_KEY).connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    await client.close();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('should report the package version to clients', () => {
    expect(client.getServerVersion()?.version).toBe(packageJson.version);
  });

  const details = {
    type: 'Run',
    moving_time: 3600,
    distance: 10000,
    indoor: true,
    color: 'green',
    not_on_fitness_chart: true,
    show_as_note: false,
  };

  it('should pass all event fields through create_event', async () => {
    const event = { start_date_local: '2026-07-03T09:00:00', category: 'WORKOUT', ...details };
    await client.callTool({ name: 'create_event', arguments: event });
    expect([...api.events.values()]).toEqual([{ ...event, id: expect.any(Number) }]);
  });

  it('should pass all event fields through update_event', async () => {
    const event = { id: 1, start_date_local: '2026-07-03T09:00:00' };
    api.events.set(1, event);
    await client.callTool({ name: 'update_event', arguments: { id: 1, ...details } });
    expect(api.events.get(1)).toEqual({ ...event, ...details });
  });

  it('should pass all workout fields through create_workout', async () => {
    const workout = { name: 'Run', type: 'Run', moving_time: 3600, distance: 10000, tags: ['a'] };
    await client.callTool({ name: 'create_workout', arguments: workout });
    expect(api.workouts).toEqual([{ ...workout, id: expect.any(Number) }]);
  });

  it('should not write anymore after the client has cancelled the call', async () => {
    api.stalled = true;
    const event = { id: 1, start_date_local: '2026-07-03T09:00:00', name: 'Old' };
    api.events.set(1, event);
    const cancel = new AbortController();
    const call = client.callTool(
      { name: 'update_event', arguments: { id: 1, name: 'New' } },
      undefined,
      {
        signal: cancel.signal,
      },
    );
    await vi.waitFor(() => expect(api.waiting).toBe(1));
    cancel.abort();
    await expect(call).rejects.toThrow();
    await vi.waitFor(() => expect(api.waiting).toBe(0));
    api.stalled = false;
    expect(api.events.get(1)).toEqual(event);
  });

  // Calls that 1.0.11 accepted, although it did not use every field
  describe.each([
    ['create_event', { start_date_local: '2026-07-03T09:00:00' }],
    ['update_event', { id: 1 }],
    ['create_workout', { name: 'Run' }],
  ])('%s with unusable fields', (name, args) => {
    const call = async (extra: object) => {
      api.events.set(1, { id: 1, start_date_local: '2026-07-03T09:00:00' });
      const result = await client.callTool({ name, arguments: { ...args, ...extra } });
      return result as { isError?: boolean; content: { type: string; text: string }[] };
    };

    it('should succeed and name the ignored fields after the unchanged JSON result', async () => {
      const { isError, content } = await call({ durationn: 60, moving_time: '1h', distance: null });
      expect(isError).toBeFalsy();
      const written = name === 'create_workout' ? api.workouts[0] : [...api.events.values()].at(-1);
      expect(written).toMatchObject(args);
      for (const field of ['durationn', 'moving_time', 'distance']) {
        expect(written).not.toHaveProperty(field);
      }
      expect(content).toHaveLength(2);
      expect(JSON.parse(content[0].text)).toEqual(written);
      expect(content[1].text).toMatch(/^Ignored fields: /);
      expect(content[1].text.slice(16).split(', ').sort()).toEqual([
        'distance',
        'durationn',
        'moving_time',
      ]);
    });

    it('should return only the JSON result when every field is used', async () => {
      const { content } = await call({ moving_time: 3600 });
      expect(content).toHaveLength(1);
      expect(JSON.parse(content[0].text)).toMatchObject({ moving_time: 3600 });
    });
  });
});
