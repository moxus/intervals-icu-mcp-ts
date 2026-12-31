/// <reference types="@cloudflare/workers-types" />
import { createMcpHandler, WorkerTransport } from 'agents/mcp';
import { readBody } from './body.js';
import { ATHLETE_ID_HEADER, readCredentials } from './credentials.js';
import { createMcpServer } from './server.js';

const corsOptions = {
  headers: `Content-Type, Accept, Authorization, mcp-session-id, mcp-protocol-version, ${ATHLETE_ID_HEADER}`,
};

export default {
  async fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response> {
    // Browsers send the CORS preflight without credentials
    if (request.method === 'OPTIONS') {
      return new WorkerTransport({ corsOptions }).handleRequest(request);
    }

    const credentials = readCredentials(request);
    if (!credentials) {
      return new Response(
        `Missing credentials: send "Authorization: Bearer <API key>" and "${ATHLETE_ID_HEADER}"`,
        // Not 401: MCP clients would start an OAuth flow, which this server does not offer
        { status: 400 },
      );
    }

    if (request.method === 'POST') {
      const body = await readBody(request);
      if (!body) return new Response('Request too large', { status: 413 });
      request = new Request(request, { body });
    }

    const server = createMcpServer(credentials.athleteId, credentials.apiKey);
    return createMcpHandler(server, { corsOptions })(request, env, ctx);
  },
};
