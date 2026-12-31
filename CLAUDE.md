# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
pnpm run build      # Bundle with tsup → dist/
pnpm test           # Run all tests (vitest)
pnpm vitest run test/utils.test.ts  # Run a single test file
pnpm run typecheck  # Type-check everything, including the Worker
pnpm run format     # Prettier (run before every commit)
pnpm start          # Start MCP server (requires env vars)
pnpm run dev:worker # Start Cloudflare Worker locally
pnpm run deploy     # Deploy Worker to Cloudflare
```

## Commit Conventions

- **Conventional Commits required**: `feat:`, `fix:`, `chore:`, etc.
- Pushing to `main` auto-releases (type check, tests and build → patch bump → NPM publish via GitHub Actions).
- For docs-only changes, include `[skip ci]` in the commit message to prevent a release.

## Architecture

This is an MCP (Model Context Protocol) server that exposes Intervals.icu fitness platform data to AI agents over stdio transport.

**Flow:** CLI (`index.ts`) → MCP Server (`server.ts`) → API Client (`api.ts`) → Intervals.icu REST API

- **`src/index.ts`** — Commander.js CLI entry point. Two modes: `verify` (credential check) and default (start MCP server). Reads `INTERVALS_ATHLETE_ID` and `INTERVALS_API_KEY` from env/.env.
- **`src/server.ts`** — Registers 10 MCP tools (get/list/create/update/delete for activities, wellness, workouts, events). Write tools and date ranges use the input schemas from `schemas.ts`. Tools return `removeNulls()`-cleaned JSON.
- **`src/api.ts`** — `IntervalsClient` wraps `fetch` with basic auth. All responses are Zod-validated. **Critical safety invariant:** events can only be created/modified/deleted if they are in the future (fetches existing event before update/delete to verify). If an event looks past by the clock of the host, the time zone of the athlete profile decides. Events at 00:00 have no time of day and stay changeable until their day is over. Requests end after 60 seconds or when the client cancels the call; `server.ts` therefore creates one client per call.
- **`src/worker.ts`** — Cloudflare Worker entry point. Takes credentials from headers via `credentials.ts` (query params are deprecated but stay supported) and serves MCP via Streamable HTTP. `body.ts` limits the request size.
- **`src/schemas.ts`** — Zod schemas for all API request/response types. Wellness, workout and event responses use `.passthrough()` to keep extra API fields; athlete and activity schemas drop them; new activity fields are `z.unknown()`, so an unexpected value cannot make an activity unreadable. Write tools accept unknown fields and name them as ignored in a second text block; fields added after 1.0.11 use `addedField()`, so an unusable value is ignored instead of rejected. Published tool names, inputs and outputs are a contract: only add to them.
- **`src/utils.ts`** — `removeNulls()` recursively strips nulls so JSON output is cleaner.

## Key Patterns

- **Tool registration** in `server.ts` follows: `server.tool(name, description, zodShape, handler)`, or `server.registerTool(name, { description, inputSchema }, handler)` for input schemas that are not a plain shape. Handlers return `{ content: [{ type: 'text', text: ... }] }`.
- **Version**: imported from `package.json`, the bundlers inline it.
- **ESM-only**: All imports use `.js` extensions (required by NodeNext module resolution).
- Tests run against `FakeIntervalsApi` (`test/fake-api.ts`), which replaces `fetch` — no real API calls in tests.
- **Package manager**: pnpm (enforced via `packageManager` field in package.json).

## Formatting

Prettier is the only formatter (no ESLint). Config in `.prettierrc`: single quotes, semicolons, 100 char width, trailing commas.
