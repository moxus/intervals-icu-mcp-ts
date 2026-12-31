export const ATHLETE_ID_HEADER = 'X-Intervals-Athlete-Id';

export interface Credentials {
  athleteId: string;
  apiKey: string;
}

/** Reads the Intervals.icu credentials of a Worker request, or undefined if incomplete. */
export function readCredentials(request: Request): Credentials | undefined {
  const headerKey = request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
  const headerId = request.headers.get(ATHLETE_ID_HEADER);
  if (headerKey && headerId) return { athleteId: headerId, apiKey: headerKey };

  // Deprecated in favor of the headers, but stays supported for existing client configurations.
  const params = new URL(request.url).searchParams;
  const athleteId = params.get('athleteId');
  const apiKey = params.get('apiKey');
  if (athleteId && apiKey) return { athleteId, apiKey };
}
