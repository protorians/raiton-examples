# 31 — Studio

**English** | [Français](./README.fr.md)

`@raiton/studio` is the contract-driven back office and developer console of a
Raiton application: generated CRUD, data explorer, queue and event inspectors,
playground, agent console and seeds. Studio is embedded in the host
application, mounts under a configurable same-origin `basePath` (`/studio` by
default) and delegates every action to the host module.

This example mounts the Studio kernel, exposes it through the application API
and demonstrates the invariants of the `0.1.0` foundation: fail-closed
configuration, capability gating, typed `StudioAction` events, an audit trail
and the `raiton studio` CLI.

- Package: `@raiton/studio` `^0.1.0`
- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5731`, global prefix `/api`
- Studio UI preview: `http://127.0.0.1:5732/studio`

## Run

```bash
# From this directory (examples/31-studio)
bun install
bun run dev
# http://localhost:5731/api/studio/health
```

From the repository root, use the `dev:studio` wrapper:

```bash
bun run dev:studio
```

`5731` is the default port. If another process already listens on it, override
it without editing the configuration:

```bash
PORT=5733 bun run dev
```

Then preview the built Studio SPA:

```bash
bun run studio:serve
# http://127.0.0.1:5732/studio
```

The published package ships its React UI in `dist/ui`. The example points
`studio.assets.directory` at `node_modules/@raiton/studio/dist/ui`, so
`kernel.health()` is green without rebuilding the SPA. If the assets are
missing, health is `degraded` and `serve` returns an actionable `503` page
instead of a blank screen.

> The preview server has its own port. `bun raiton studio serve` alone uses the
> CLI default (`5711`); `bun run studio:serve` passes `--port 5732`. Always open
> the URL printed on startup.
>
> If `serve` answers `503`, run `bun raiton studio doctor --json`. The configured
> `assets.directory` has no `index.html`. `bun run build:ui` only exists in the
> `@raiton/studio` package repository; a plain install already ships `dist/ui`,
> so point `raiton-studio.config.json` at
> `node_modules/@raiton/studio/dist/ui` (as this example does) instead of running
> a build from the example.

## Routes

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/studio/health` | Kernel report, checks and links to the UI |
| `GET` | `/api/studio/capabilities` | Enabled capabilities and their prerequisites |
| `GET` | `/api/studio/config` | Safe configuration summary (no token, no secret) |
| `GET` | `/api/studio/actions` | Audit trail, optionally filtered by `?tenantId=` |
| `POST` | `/api/studio/actions` | Capability-gated action, `StudioAction` event and audit proof |

```bash
curl http://localhost:5731/api/studio/health
curl http://localhost:5731/api/studio/capabilities

curl -X POST http://localhost:5731/api/studio/actions \
  -H 'content-type: application/json' \
  -d '{
    "action": "orders.replay",
    "resource": "order_42",
    "capability": "playground",
    "actorId": "ada",
    "tenantId": "acme",
    "correlationId": "corr-1"
  }'
```

The accepted action returns the audit proof and emits `StudioAction` with the
same correlation id:

```json
{
  "decision": "allowed",
  "capability": "playground",
  "audit": {
    "id": "…",
    "action": "orders.replay",
    "resource": "order_42",
    "capability": "playground",
    "decision": "allowed",
    "actorId": "ada",
    "tenantId": "acme",
    "correlationId": "corr-1",
    "occurredAt": "…"
  }
}
```

## Capability gating

The example enables `crud`, `data-explorer`, `inspectors`, `playground` and
`seeds`; `agent-console`, `pipelines`, `debug-tools`, `observability`,
`database` and `hub` stay disabled.

| Request | Status | Stable code |
| --- | ---: | --- |
| `POST` with `capability: "agent-console"` | `403` | `STUDIO_CAPABILITY_DISABLED` |
| `POST` with an unknown capability | `422` | `STUDIO_CAPABILITY_UNKNOWN` |
| `POST` without a non-empty `action` | `422` | `STUDIO_ACTION_INVALID` |
| `POST /api/studio/health` | `405` | `METHOD_NOT_ALLOWED` |

A disabled capability mounts nothing and emits nothing. The refusal happens
before the audit entry and the event, which is the same fail-closed contract the
Studio routes apply.

## Configuration

`raiton.config.ts` configures the embedded plugin:

```ts
studio: {
  enabled: true,
  basePath: "/studio",
  auth: {mode: "bearer"},
  capabilities: {
    crud: true,
    dataExplorer: true,
    inspectors: true,
    playground: true,
    agentConsole: false,
    seeds: true,
    // planned capabilities stay false
  },
  ui: {defaultLocale: "en", locales: ["en", "fr"]},
  assets: {directory: "./node_modules/@raiton/studio/dist/ui"},
}
```

`raiton-studio.config.json` is the file written by `raiton studio init` and read
by the CLI (`doctor`, `capabilities`, `serve`). It points at the same base path,
capabilities and built UI.

Precedence and validation:

1. defaults;
2. `raiton-studio.config.json` (CLI) or `studio` in `raiton.config.ts` (plugin);
3. environment overrides (`STUDIO_ENABLED`, `STUDIO_BASE_PATH`,
   `STUDIO_CAPABILITIES`).

An unknown capability, a missing dependency (`data-explorer`, `inspectors`,
`playground` and `seeds` require `crud`) or a relative/invalid base path throws a
stable `StudioError` before the application serves traffic. Studio is disabled
by default in production (`NODE_ENV=production`).

## CLI

```bash
bun raiton studio capabilities --json
bun raiton studio doctor --json
bun raiton studio init --base-path /admin --capabilities crud,inspectors --dry-run
bun raiton studio serve --port 5732
```

Exit codes are stable: `0` success, `1` usage/refusal, `2` configuration or
runtime failure. JSON output never contains a token or a connection string.

## Plugin and artifacts

`main.ts` registers nothing: `@raiton/studio` declares
`package.json#raiton.artifacts`, so the package bridge discovers `StudioPlugin`
and the thread mounts it before the server opens. `raiton.config.ts` keeps
`artifacts.packages: true` with `packageAllowlist: ["@raiton/studio"]` to bound
discovery to this Bolt. The plugin is idempotent, so an explicit
`app.register(StudioPlugin)` — used by the tests for isolation — cannot
double-mount it.

The plugin:

1. reads the `studio` block from the project configuration;
2. resolves and validates the configuration;
3. creates one `StudioKernel` and installs it in `StudioRuntime`;
4. publishes `StudioStarted` on the `onStart` hook.

## Tests

```bash
bun test
```

The suite covers:

- configuration defaults, base-path normalization, environment overrides,
  fail-closed capability dependencies and configuration round-trips;
- kernel health in `healthy`, `degraded` and `unhealthy` states;
- package-bridge discovery: `BridgeLoader` finds `@raiton/studio` and mounts
  `StudioPlugin` without `app.register`;
- health, capabilities, configuration and action routes through
  `Application.handle`;
- `StudioAction` emission, audit proof, tenant filtering and capability refusal;
- the CLI service (`doctor`, `capabilities`, `init`, dry-run and exit codes).

No real credential, database or model is used. The host application owns
authentication: bearer tokens are issued by `@raiton/auth`, never stored by
Studio.

## Notes

- This example requires `@raiton/studio@^0.1.0` in the registry. If your
  registry does not expose `0.1.0` yet, publish it or point the range at a
  published prerelease, then run `bun install`.
- Studio is same-origin only: no CORS, no iframe, strict CSP and a configurable
  base path.
- A disabled capability costs nothing at runtime: it mounts no route, table,
  command, MCP tool or UI view.
- See the [package README](https://github.com/protorians/raiton-studio) for the
  full capability roadmap. `pipelines`, `debug-tools`, `observability`,
  `database` and `hub` are planned extensions.
