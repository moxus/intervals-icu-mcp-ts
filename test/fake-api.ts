import { vi } from 'vitest';

type Json = Record<string, unknown>;

export const ATHLETE_ID = 'i1';
export const API_KEY = 'test-key';

/**
 * In-memory stand-in for the Intervals.icu REST API. It enforces auth, methods and
 * date filters like the real service, so a malformed request fails or changes the result.
 */
export class FakeIntervalsApi {
  timezone: string | null = 'Europe/Vienna';
  events = new Map<number, Json>();
  workouts: Json[] = [];
  activities: Json[] = [];
  wellness: Json[] = [];
  /** When set, requests get no answer until they are cancelled. */
  stalled = false;
  waiting = 0;
  private nextId = 100;

  install() {
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (this.stalled) {
        this.waiting++;
        await new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            this.waiting--;
            reject(init.signal!.reason);
          });
        });
      }
      return this.handle(new Request(url, init));
    });
  }

  private async handle(request: Request): Promise<Response> {
    if (request.headers.get('Authorization') !== `Basic ${btoa(`API_KEY:${API_KEY}`)}`) {
      return Response.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace('/api/v1', '');
    const athlete = `/athlete/${ATHLETE_ID}`;
    const route = `${request.method} ${path}`;
    const text = await request.text();
    const body: Json = text ? JSON.parse(text) : {};
    const inRange = (date: unknown) => {
      const day = String(date).slice(0, 10);
      return day >= url.searchParams.get('oldest')! && day <= url.searchParams.get('newest')!;
    };

    switch (route) {
      case `GET ${athlete}`:
        return Response.json({ id: ATHLETE_ID, timezone: this.timezone });
      case `GET ${athlete}/activities`:
        return Response.json(this.activities.filter((a) => inRange(a.start_date_local)));
      case `GET ${athlete}/wellness.json`:
        return Response.json(this.wellness.filter((w) => inRange(w.id)));
      case `GET ${athlete}/workouts`:
        return Response.json(this.workouts);
      case `POST ${athlete}/workouts`: {
        const workout = { ...body, id: this.nextId++ };
        this.workouts.push(workout);
        return Response.json(workout);
      }
      case `GET ${athlete}/events`:
        return Response.json([...this.events.values()].filter((e) => inRange(e.start_date_local)));
      case `POST ${athlete}/events`: {
        const existing =
          url.searchParams.get('upsertOnUid') === 'true' &&
          [...this.events.values()].find((e) => e.uid === body.uid);
        const event = { ...body, id: existing ? Number(existing.id) : this.nextId++ };
        this.events.set(event.id, event);
        return Response.json(event);
      }
    }

    const activity = this.activities.find(
      (a) => route === `GET /activity/${encodeURIComponent(String(a.id))}`,
    );
    if (activity) return Response.json(activity);

    const id = Number(path.match(/\/events\/(\d+)$/)?.[1]);
    const event = this.events.get(id);
    if (event && path === `${athlete}/events/${id}`) {
      if (request.method === 'GET') return Response.json(event);
      if (request.method === 'PUT') {
        this.events.set(id, { ...event, ...body });
        return Response.json(this.events.get(id));
      }
      if (request.method === 'DELETE') {
        this.events.delete(id);
        return Response.json({});
      }
    }
    return Response.json({ error: `No route: ${route}` }, { status: 404 });
  }
}
