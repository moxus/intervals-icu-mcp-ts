import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { IntervalsClient } from './api.js';
import packageJson from '../package.json' with { type: 'json' };
import { removeNulls } from './utils.js';
import {
  DateRangeSchema,
  CreateEventSchema,
  UpdateEventSchema,
  CreateWorkoutSchema,
} from './schemas.js';

/** Names the fields of a call that were not used, in a separate block after the JSON result. */
function ignoredFields(args: Record<string, unknown>, used: Record<string, unknown>) {
  const ignored = Object.keys(args).filter((key) => used[key] === undefined);
  if (ignored.length === 0) return [];
  return [{ type: 'text' as const, text: `Ignored fields: ${ignored.join(', ')}` }];
}

const UpdateEventInputSchema = UpdateEventSchema.extend({
  id: z.number().int().describe('Event ID'),
});

export function createMcpServer(athleteId: string, apiKey: string): McpServer {
  const server = new McpServer({
    name: 'intervals-mcp',
    version: packageJson.version,
  });

  // One client per call, so that a cancelled call also stops its requests
  const clientFor = ({ signal }: { signal: AbortSignal }) =>
    new IntervalsClient(athleteId, apiKey, signal);

  // --- Tools ---

  server.tool(
    'get_athlete_profile',
    'Get the profile of the configured athlete.',
    {}, // No args
    async (_args, extra) => {
      const profile = await clientFor(extra).getAthleteProfile();
      return {
        content: [{ type: 'text', text: JSON.stringify(removeNulls(profile), null, 2) }],
      };
    },
  );

  // The summary view saves tokens; get_activity returns the full details
  server.tool(
    'list_activities',
    'List activity summaries for a date range. Returns ONLY compact identification data (id, date, name, type, distance, moving_time, elevation, heart rate, speed, training load, fitness/fatigue, calories, source). A "_note" says why the data of an activity is missing. To analyze an activity in depth, you MUST call get_activity — it returns 100+ fields including power, cadence, zones, weather, performance metrics, intervals, and more.',
    DateRangeSchema.shape,
    async ({ oldest, newest }, extra) => {
      const activities = await clientFor(extra).getActivitiesSummary(oldest, newest);
      return {
        content: [{ type: 'text', text: JSON.stringify(removeNulls(activities), null, 2) }],
      };
    },
  );

  server.tool(
    'get_activity',
    "Get FULL details of a specific activity by ID. Returns 100+ fields far beyond what list_activities provides, including: power (avg, weighted, FTP, W', joules), cadence, pace/GAP, zone times (HR/power/pace), performance metrics (efficiency factor, variability index, decoupling, polarization index), weather conditions, temperature, RPE/feel, intervals summary, achievements, gear, and tags. Always use this when answering questions about a specific activity.",
    {
      id: z.string().describe('The Activity ID'),
    },
    async ({ id }, extra) => {
      const activity = await clientFor(extra).getActivity(id);
      return {
        content: [{ type: 'text', text: JSON.stringify(removeNulls(activity), null, 2) }],
      };
    },
  );

  server.tool(
    'list_wellness',
    'List wellness data (sleep, fatigue, etc.) for the athlete within a date range.',
    DateRangeSchema.shape,
    async ({ oldest, newest }, extra) => {
      const wellness = await clientFor(extra).getWellness(oldest, newest);
      return {
        content: [{ type: 'text', text: JSON.stringify(removeNulls(wellness), null, 2) }],
      };
    },
  );

  server.tool(
    'list_workouts',
    "List all workouts in the athlete's library.",
    {},
    async (_args, extra) => {
      const workouts = await clientFor(extra).getWorkouts();
      return {
        content: [{ type: 'text', text: JSON.stringify(removeNulls(workouts), null, 2) }],
      };
    },
  );

  server.registerTool(
    'create_workout',
    {
      description:
        'Create a new workout in the library. If a call failed or timed out, check list_workouts before repeating it: the workout may exist already.',
      inputSchema: CreateWorkoutSchema.passthrough(),
    },
    async (args, extra) => {
      const input = CreateWorkoutSchema.parse(args);
      const workout = await clientFor(extra).createWorkout(input);
      return {
        content: [
          { type: 'text', text: JSON.stringify(removeNulls(workout), null, 2) },
          ...ignoredFields(args, input),
        ],
      };
    },
  );

  server.tool(
    'list_events',
    'List calendar events (planned workouts, notes, races, etc.) within a date range. Returns event details including workout descriptions/steps.',
    DateRangeSchema.shape,
    async ({ oldest, newest }, extra) => {
      const events = await clientFor(extra).getEvents(oldest, newest);
      return {
        content: [{ type: 'text', text: JSON.stringify(removeNulls(events), null, 2) }],
      };
    },
  );

  server.registerTool(
    'create_event',
    {
      description:
        'Create a new event on the calendar (must be in the future, or today at 00:00:00 for no time of day).',
      inputSchema: CreateEventSchema.passthrough(),
    },
    async (args, extra) => {
      const input = CreateEventSchema.parse(args);
      const event = await clientFor(extra).createEvent(input);
      return {
        content: [
          { type: 'text', text: JSON.stringify(removeNulls(event), null, 2) },
          ...ignoredFields(args, input),
        ],
      };
    },
  );

  server.registerTool(
    'update_event',
    {
      description:
        "Update a future event on the calendar, or one of today's without a time of day (00:00:00).",
      inputSchema: UpdateEventInputSchema.passthrough(),
    },
    async (args, extra) => {
      const input = UpdateEventInputSchema.parse(args);
      const { id, ...updateData } = input;
      const event = await clientFor(extra).updateEvent(id, updateData);
      return {
        content: [
          { type: 'text', text: JSON.stringify(removeNulls(event), null, 2) },
          ...ignoredFields(args, input),
        ],
      };
    },
  );

  server.tool(
    'delete_future_event',
    "Delete a future event from the calendar, or one of today's without a time of day (00:00:00).",
    {
      id: z.number().int().describe('Event ID'),
    },
    async ({ id }, extra) => {
      const result = await clientFor(extra).deleteEvent(id);
      return {
        content: [{ type: 'text', text: JSON.stringify(removeNulls(result), null, 2) }],
      };
    },
  );

  return server;
}

export async function startServer(athleteId: string, apiKey: string) {
  const server = createMcpServer(athleteId, apiKey);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
