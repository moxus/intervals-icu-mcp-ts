import { describe, expect, it } from 'vitest';
import { readBody } from '../src/body.js';

const post = (body: BodyInit) =>
  new Request('https://example.com', { method: 'POST', body, duplex: 'half' } as RequestInit);

describe('readBody', () => {
  it('should return a body up to the limit unchanged', async () => {
    const body = await readBody(post('ä123'), 5);
    expect(new TextDecoder().decode(body)).toBe('ä123');
  });

  it('should stop reading a body without a length once it is over the limit', async () => {
    let sent = 0;
    const endless = new ReadableStream({
      pull(controller) {
        sent++;
        controller.enqueue(new Uint8Array(10));
      },
    });
    await expect(readBody(post(endless), 25)).resolves.toBeUndefined();
    expect(sent).toBeLessThan(10);
  });

  it('should return an empty body', async () => {
    const body = await readBody(new Request('https://example.com', { method: 'POST' }));
    expect(body?.byteLength).toBe(0);
  });
});
