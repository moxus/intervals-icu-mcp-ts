// Far more than the largest tool call needs
export const MAX_BODY_BYTES = 256 * 1024;

/** Reads a request body, or returns undefined as soon as it exceeds `maxBytes`. */
export async function readBody(
  request: Request,
  maxBytes = MAX_BODY_BYTES,
): Promise<ArrayBuffer | undefined> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  // Counted while reading, because Content-Length is optional
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return new Blob(chunks).arrayBuffer();
}
