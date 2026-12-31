import {
  ActivitySchema,
  ActivitySummarySchema,
  AthleteProfileSchema,
  EventSchema,
  WellnessSchema,
  WorkoutSchema,
  CreateEventSchema,
  UpdateEventSchema,
  CreateWorkoutSchema,
} from './schemas.js';
import { z } from 'zod';

const API_BASE_URL = 'https://intervals.icu/api/v1';
// MCP clients based on the TypeScript SDK give up after 60 seconds by default
const REQUEST_TIMEOUT_MS = 60_000;

export class IntervalsClient {
  private baseUrl: string;
  private athleteId: string;
  private authHeader: string;

  /** `signal` cancels all requests of this client. */
  constructor(
    athleteId: string,
    apiKey: string,
    private signal?: AbortSignal,
  ) {
    this.baseUrl = API_BASE_URL;
    this.athleteId = encodeURIComponent(athleteId);
    this.authHeader = 'Basic ' + btoa(`API_KEY:${apiKey}`);
  }

  // --- Helper to make requests ---
  private async request(path: string, options: RequestInit = {}): Promise<any> {
    const { ok, status, statusText, text } = await this.send(path, options);

    if (!ok) {
      let message = statusText;
      try {
        const body = JSON.parse(text);
        if (body && typeof body === 'object' && 'error' in body) {
          message = body.error;
        }
      } catch {
        // ignore JSON parse errors
      }
      throw new Error(`Intervals.icu API Error: ${status} - ${message}`);
    }

    // DELETE responses may have no body
    return text ? JSON.parse(text) : undefined;
  }

  /** Sends a request and reads the whole answer, unless it is cancelled or takes too long. */
  private async send(path: string, options: RequestInit) {
    this.signal?.throwIfAborted();
    // AbortSignal.any() would need Node 20.3
    const controller = new AbortController();
    const cancel = () => controller.abort(this.signal?.reason);
    this.signal?.addEventListener('abort', cancel);
    const timer = setTimeout(
      () => controller.abort(new Error(`No answer within ${REQUEST_TIMEOUT_MS / 1000} seconds`)),
      REQUEST_TIMEOUT_MS,
    );

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...options,
        headers: { Authorization: this.authHeader, 'Content-Type': 'application/json' },
        signal: controller.signal,
      });
      const { ok, status, statusText } = response;
      return { ok, status, statusText, text: await response.text() };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const hint = options.method
        ? ' The change may have been saved anyway: check the current data before trying again.'
        : '';
      throw new Error(`Intervals.icu request failed: ${reason}.${hint}`, { cause: error });
    } finally {
      clearTimeout(timer);
      this.signal?.removeEventListener('abort', cancel);
    }
  }

  private async get(path: string, params?: Record<string, string>): Promise<any> {
    let url = path;
    if (params) {
      const searchParams = new URLSearchParams(params);
      url += `?${searchParams.toString()}`;
    }
    return this.request(url);
  }

  private async post(path: string, body: any): Promise<any> {
    return this.request(path, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  private async put(path: string, body: any): Promise<any> {
    return this.request(path, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  private async del(path: string): Promise<any> {
    return this.request(path, { method: 'DELETE' });
  }

  // --- Athlete ---
  async getAthleteProfile() {
    const data = await this.get(`/athlete/${this.athleteId}`);
    return AthleteProfileSchema.parse(data);
  }

  // --- Activities ---
  async getActivitiesSummary(oldest: string, newest: string) {
    const data = await this.get(`/athlete/${this.athleteId}/activities`, { oldest, newest });
    return z.array(ActivitySummarySchema).parse(data);
  }

  async getActivity(activityId: string) {
    const data = await this.get(`/activity/${encodeURIComponent(activityId)}`);
    return ActivitySchema.parse(data);
  }

  // --- Wellness ---
  async getWellness(oldest: string, newest: string) {
    const data = await this.get(`/athlete/${this.athleteId}/wellness.json`, { oldest, newest });
    return z.array(WellnessSchema).parse(data);
  }

  // --- Library (Workouts) ---
  async getWorkouts() {
    const data = await this.get(`/athlete/${this.athleteId}/workouts`);
    return z.array(WorkoutSchema).parse(data);
  }

  async createWorkout(workout: z.infer<typeof CreateWorkoutSchema>) {
    const data = await this.post(`/athlete/${this.athleteId}/workouts`, workout);
    return WorkoutSchema.parse(data);
  }

  // --- Events (Calendar) ---
  async getEvents(oldest: string, newest: string) {
    const data = await this.get(`/athlete/${this.athleteId}/events`, { oldest, newest });
    return z.array(EventSchema).parse(data);
  }

  /**
   * `start_date_local` is in the athlete's time zone, which may differ from the host's.
   * An event that is still ahead by the host's clock is accepted without asking for the profile.
   * Midnight means "no time of day" (planned workouts are stored that way), so such an event
   * counts as past only once its day is over.
   */
  private async isPast(startDateLocal: string): Promise<boolean> {
    if (!(new Date(startDateLocal) < new Date())) return false;

    const { timezone } = await this.getAthleteProfile();
    // The Swedish locale formats as "YYYY-MM-DD HH:mm:ss"
    const now = new Date()
      .toLocaleString('sv-SE', { timeZone: timezone || undefined })
      .replace(' ', 'T');
    const [day, time] = startDateLocal.split('T');
    return time === '00:00:00' ? day < now.slice(0, 10) : startDateLocal < now;
  }

  async createEvent({ idempotency_key, ...event }: z.infer<typeof CreateEventSchema>) {
    if (await this.isPast(event.start_date_local)) {
      throw new Error('Cannot create events in the past.');
    }

    const path = `/athlete/${this.athleteId}/events`;
    if (!idempotency_key) return EventSchema.parse(await this.post(path, event));

    // The date is part of the uid, so a key that is reused for another day cannot replace
    // an earlier event.
    const uid = `intervals-mcp-${event.start_date_local}-${idempotency_key}`;
    const data = await this.post(`${path}?upsertOnUid=true`, { ...event, uid });
    return EventSchema.parse(data);
  }

  async updateEvent(id: number, event: z.infer<typeof UpdateEventSchema>) {
    const existingEvent = await this.getEvent(id);
    if (await this.isPast(existingEvent.start_date_local)) {
      throw new Error('Cannot modify past events.');
    }

    const data = await this.put(`/athlete/${this.athleteId}/events/${id}`, event);
    return EventSchema.parse(data);
  }

  async deleteEvent(id: number) {
    const existingEvent = await this.getEvent(id);
    if (await this.isPast(existingEvent.start_date_local)) {
      throw new Error('Cannot delete past events.');
    }

    await this.del(`/athlete/${this.athleteId}/events/${id}`);
    return { success: true, id };
  }

  private async getEvent(id: number) {
    return EventSchema.parse(await this.get(`/athlete/${this.athleteId}/events/${id}`));
  }
}
