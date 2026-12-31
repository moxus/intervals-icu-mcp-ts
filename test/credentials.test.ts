import { describe, expect, it } from 'vitest';
import { readCredentials } from '../src/credentials.js';

const URL_BASE = 'https://worker.example/mcp';
const headers = { Authorization: 'Bearer header-key', 'X-Intervals-Athlete-Id': 'i1' };

describe('readCredentials', () => {
  it('should read credentials from headers', () => {
    expect(readCredentials(new Request(URL_BASE, { headers }))).toEqual({
      athleteId: 'i1',
      apiKey: 'header-key',
    });
  });

  it('should still read credentials from query parameters', () => {
    expect(readCredentials(new Request(`${URL_BASE}?athleteId=i2&apiKey=url-key`))).toEqual({
      athleteId: 'i2',
      apiKey: 'url-key',
    });
  });

  it('should prefer headers over query parameters', () => {
    const request = new Request(`${URL_BASE}?athleteId=i2&apiKey=url-key`, { headers });
    expect(readCredentials(request)).toEqual({ athleteId: 'i1', apiKey: 'header-key' });
  });

  it.each([
    ['nothing', '', {}],
    ['only the key header', '', { Authorization: 'Bearer header-key' }],
    ['only the athlete header', '', { 'X-Intervals-Athlete-Id': 'i1' }],
    ['another auth scheme', '', { ...headers, Authorization: 'Basic abc' }],
    ['only one query parameter', '?athleteId=i2', {}],
    ['one header and one parameter', '?apiKey=url-key', { 'X-Intervals-Athlete-Id': 'i1' }],
  ])('should return undefined for %s', (_case, query, partial) => {
    const request = new Request(URL_BASE + query, { headers: partial as Record<string, string> });
    expect(readCredentials(request)).toBeUndefined();
  });
});
