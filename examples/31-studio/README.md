# 31 — Studio

**English** | [Français](./README.fr.md)

`@raiton/studio` is the contract-driven back office and developer console of a
Raiton application: generated CRUD, data explorer, queue and event inspectors,
playground, agent console, seeds, pipelines, debug tools, observability, project
database, multi-project hub and a deterministic architecture map.

This example wires the **complete Studio surface** into a Bun application and
preloads a realistic dataset for every one of the twelve capabilities. The SPA
and its REST/GraphQL/MCP API are mounted under `/studio`; the host application
also exposes a compact `/api/studio/*` controller for plain HTTP inspection.

- Package: `@raiton/studio` `^0.5.0`
- Framework: `raiton` `6.22.0-beta.48`
- Runtime: **Bun** (`>= 1.4`)
- Host port: `5731`, global prefix `/api`
- Embedded console: `http://127.0.0.1:5731/studio`
- Standalone console: `http://127.0.0.1:5732/studio`

## Run

```bash
# From this directory (examples/31-studio)
bun install
bun run dev
# open http://localhost:5731/studio
```

From the repository root, use the `dev:studio` wrapper:

```bash
bun run dev:studio
```

`5731` is the default port. If another process already listens on it, override
it without editing the configuration:

```bash
PORT=5755 bun run dev
```

Run Studio alone, with the same dataset, when you only need the console:

```bash
bun run studio:serve
# http://127.0.0.1:5732/studio
```

The published package ships its React SPA in `dist/ui`. Both entry points point
`studio.assets.directory` at `node_modules/@raiton/studio/dist/ui`, so
`kernel.health()` is green without rebuilding the SPA.

## Demo dataset

Every capability receives deterministic, non-sensitive data. All values are
generated from indexes; no real customer, payment or credential is stored.

| Capability | Demo data |
| --- | --- |
| `crud` | 7 resources — `commerce.orders` (72), `commerce.customers` (36), `commerce.products` (28), `billing.invoices` (48), `support.tickets` (42), `iam.users` (20, sensitive fields), `observability.audit_logs` (32, read-only) |
| `data-explorer` | 6 saved views (shared/private and tenant-scoped), filters, sorting, pagination and export on every writable resource |
| `inspectors` | 6 queues (`orders`, `emails`, `payments`, `webhooks`, `search-index`, `reports`), 42 jobs across every status, 32 events with outbox states, replayable failed/DLQ jobs |
| `playground` | 14 historical runs across `command`, `query`, `route` and `mcp`, including success, error and timeout cases |
| `agent-console` | 10 runs across `completed`, `failed`, `running` and `awaiting-approval`, with tools, timelines, costs and approvals |
| `seeds` | 4 packs (`commerce-demo`, `support-demo`, `analytics-demo`, `production-baseline`) with environment guards, dry-run and one recorded run |
| `pipelines` | 10 routes with middleware, guards, validation, cache, events, jobs and input/output schemas; graph, timelines, plugins, ecosystem and manifest diff |
| `debug-tools` | 22 request traces (2xx/4xx/5xx, replayable and confirmed), 40 redacted log lines, explain and replay |
| `observability` | 30 metric windows over 15 minutes, per-route p50/p95/p99, storage snapshot and process stats |
| `database` | 9 tables (`users`, `customers`, `orders`, `order_items`, `products`, `invoices`, `payments`, `audit_logs`, `events`), realistic rows, indexes, foreign keys, masking and guarded writes |
| `hub` | 4 catalogued projects (healthy, degraded, unreachable), resolved through a deterministic fake fetch so no network is required |
| `architecture` | Source scan of this example plus a rich live manifest (routes, plugins, injection, events, queues, hooks, resources) |

The project database adapter is in-memory and supports simple `SELECT`,
`INSERT`, `UPDATE ... WHERE` and `DELETE ... WHERE` statements. Writes still go
through Studio's SQL guard, `studio:db:write` scope, confirmation flag and
environment allowlist.

## Demo actors

Authentication is delegated to Studio. The workspace registers three demo
tokens and keeps the development loopback bypass for the local SPA. These tokens
are explicit placeholders, not secrets.

| Actor | Token | Tenant | Scopes |
| --- | --- | --- | --- |
| Loopback (default UI) | none | none | all Studio scopes (localhost only) |
| Ada — demo admin | `studio-demo-token` | all tenants | all Studio scopes |
| Grace — Acme operator | `studio-acme-token` | `acme` | read, query, inspect, playground, replay, seed, db:read |
| Linus — Globex reader | `studio-globex-token` | `globex` | read, query, inspect |

```bash
curl -H 'Authorization: Bearer studio-acme-token' \
  http://localhost:5731/studio/api/resources/commerce/orders/items?limit=3
```

The Acme operator sees only `acme` rows and receives `403` on database writes.
The Globex reader receives `403` on the playground. The loopback bypass is
rejected outside localhost and is forbidden in production.

## Surfaces to explore

Open `http://localhost:5731/studio` for the SPA. Every view is backed by the
dataset above: resources, data explorer, saved views, queues/jobs/events,
playground history, agent runs, seeds, pipelines, debug journal, observability,
database, hub, diagnostics and architecture map.

Representative API calls (the same endpoints the SPA uses):

```bash
# Health, session, resources and a filtered page
curl http://localhost:5731/studio/api/health
curl http://localhost:5731/studio/api/session
curl http://localhost:5731/studio/api/resources
curl 'http://localhost:5731/studio/api/resources/commerce/orders/items?limit=5&sort=total:desc'

# Inspectors, playground, agents and pipelines
curl http://localhost:5731/studio/api/inspectors/queues
curl http://localhost:5731/studio/api/inspectors/queues/orders/jobs
curl http://localhost:5731/studio/api/playground/runs
curl http://localhost:5731/studio/api/agents/runs
curl http://localhost:5731/studio/api/pipelines/graph

# Debug, observability, database, seeds, hub and architecture
curl http://localhost:5731/studio/api/debug/requests
curl http://localhost:5731/studio/api/observability/summary
curl http://localhost:5731/studio/api/database/schema
curl http://localhost:5731/studio/api/seeds
curl http://localhost:5731/studio/api/hub/projects
curl http://localhost:5731/studio/api/architecture/summary

# Run an action, a guarded write and a dry-run seed
curl -X POST http://localhost:5731/studio/api/playground/run \
  -H 'content-type: application/json' \
  -d '{"kind":"query","target":"commerce.orders.list","input":{"limit":3}}'

curl -X POST http://localhost:5731/studio/api/database/query \
  -H 'content-type: application/json' \
  -d '{"sql":"UPDATE orders SET status = '\''refunded'\'' WHERE id = '\''order_0001'\''","confirmation":true}'

curl -X POST http://localhost:5731/studio/api/seeds/commerce-demo/apply \
  -H 'content-type: application/json' \
  -d '{"dryRun":true}'

# MCP bridge and optional GraphQL surface
curl http://localhost:5731/studio/api/mcp/tools
curl -X POST http://localhost:5731/studio/api/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"{ resources }"}'
```

The host-facing controller remains available at `/api/studio/*`:

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/studio/health` | Kernel report, checks and links to the UI |
| `GET` | `/api/studio/capabilities` | Enabled capabilities and prerequisites |
| `GET` | `/api/studio/config` | Safe configuration summary (no token, no secret) |
| `GET` | `/api/studio/actions` | Audit trail, optionally filtered by `?tenantId=` |
| `POST` | `/api/studio/actions` | Capability-gated action, `StudioAction` event and audit proof |

## Configuration

Two files describe the same configuration:

- `raiton.config.ts` — the embedded plugin block read by `StudioPlugin` and by
  the workspace plugin when RaitonConfig is synced;
- `raiton-studio.config.json` — the versionable file read by the CLI (`doctor`,
  `capabilities`, `serve`) and by the standalone entry point.

Both enable the twelve capabilities, five UI locales (`en`, `zh-CN`, `hi`, `es`,
`fr`), a 5-second observability scrape with 15 minutes of history, the packaged
UI assets and development-only database writes:

```ts
studio: {
  enabled: true,
  basePath: "/studio",
  auth: {mode: "loopback"},
  capabilities: {crud: true, dataExplorer: true, /* … all twelve … */},
  database: {
    source: "project-orm",
    readOnly: false,
    allowWrite: true,
    maxRows: 1_000,
    timeoutMs: 5_000,
  },
  ui: {defaultLocale: "en", locales: ["en", "zh-CN", "hi", "es", "fr"]},
  assets: {directory: "./node_modules/@raiton/studio/dist/ui"},
}
```

Precedence and validation:

1. defaults;
2. `raiton-studio.config.json` (CLI/standalone) or `studio` in
   `raiton.config.ts` (plugin);
3. environment overrides (`STUDIO_ENABLED`, `STUDIO_BASE_PATH`,
   `STUDIO_CAPABILITIES`, `STUDIO_AUTH_MODE`).

An unknown capability, a missing dependency, an invalid base path or a
production loopback bypass throws a stable `StudioError` before traffic is
served. Database writes are enabled **for this demo only** and still require the
`studio:db:write` scope, `confirmation: true` and a development/test environment.

## Plugin and artifacts

`main.ts` registers nothing. Two discovery paths cooperate:

1. the package bridge reads `@raiton/studio` `package.json#raiton.artifacts`,
   discovers `StudioPlugin` and mounts it (`artifacts.packages: true`,
   `packageAllowlist: ["@raiton/studio"]`);
2. the local suffix scan discovers `source/studio/studio-workspace.plugin.ts`
   and mounts `StudioWorkspacePlugin`.

`StudioWorkspacePlugin` builds the rich `StudioKernel`, serves the complete
Studio fetch handler (API + SPA) on `studio.basePath` for paths up to eight
segments deep, and re-asserts the workspace kernel on the `onStart` hook so the
kernel installed by `StudioPlugin` never replaces the seeded one. Both plugins
are idempotent.

`source/studio/workspace.ts` is the single place that assembles the dataset:
repositories, saved views, playground history, inspectors, agents, debug
journal, metrics, database, seeds, pipelines, manifest, diagnostics and hub.

## CLI

```bash
bun raiton studio capabilities --json
bun raiton studio doctor --json
bun raiton studio init --base-path /admin --capabilities crud,inspectors --dry-run
bun raiton studio seed --pack commerce-demo --dry-run --confirm
bun raiton studio hub --json
bun raiton studio map --format json --out .raiton/architecture-map.json
bun raiton studio serve --port 5732
bun run studio:serve        # standalone workspace dataset on 5732
```

`studio.seeds.json` mirrors the four workspace packs so the CLI `seed` command
has the same data. `map` scans this example and writes the deterministic
architecture graph; `hub` reads `studio.projects.json`. The same commands are
available as package scripts:

```bash
bun run studio:doctor
bun run studio:seed
bun run studio:map
bun run studio:hub
```

Exit codes are stable: `0` success, `1` usage/refusal, `2` configuration or
runtime failure. JSON output never contains a token or a connection string.

## Tests

```bash
bun test
bun run typecheck
```

The suite covers:

- configuration defaults, base-path normalization, environment overrides,
  fail-closed capability dependencies and configuration round-trips;
- kernel health in `healthy`, `degraded` and `unhealthy` states;
- package-bridge discovery of `StudioPlugin` without `app.register`;
- the seeded workspace: every resource, saved views, playground history,
  queues/jobs/events, agent runs, debug traces, metrics, database schema/rows,
  seeds, pipeline graph and architecture summary;
- the complete Studio fetch handler: SPA, base path, REST, GraphQL and MCP;
- capability gating, database writes and SQL guard, seed dry-run, job/agent/debug
  replays, scope enforcement and tenant isolation;
- the CLI service (`doctor`, `capabilities`, `init`, dry-run and exit codes).

No real credential, database or model is used. Demo tokens are placeholders;
the host application owns production authentication, and Studio never persists
a bearer token.

## Notes

- Studio is same-origin only: no CORS, no iframe, strict CSP and a configurable
  base path.
- A disabled capability costs nothing at runtime: it mounts no route, table,
  command, MCP tool or UI view.
- The architecture map is deterministic: it scans source and the live manifest,
  never calls an AI model or the network.
- See the [package README](https://github.com/protorians/raiton-studio) for the
  full capability reference.
