# 11 — Plugins

**English** | [Français](./README.fr.md)

Decorated plugins, request lifecycle hooks, a global middleware, plugin-owned
routes and scope composition with a sub-plugin.

- Framework: `raiton` `6.22.0-beta.48`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5721`, global prefix `/api`

## Run

```bash
bun install            # from the repository root
bun run dev:plugins    # from the repository root
# or
cd examples/11-plugins && bun run dev
```

The server listens on **http://localhost:5721** with the `/api` prefix.

## Plugins

| Plugin | Declaration | Origin | Effects |
| --- | --- | --- | --- |
| `TelemetryPlugin` | `@Plugin({name: "telemetry"})` | `*.plugin.ts` scan | `onRequest`/`onResponse` hooks, `x-telemetry` middleware, `GET /telemetry/summary` |
| `AnalyticsPlugin` | `@Plugin({name: "analytics"})` | `*.plugin.ts` scan | `onRequest` hook, composes `AnalyticsRoutesPlugin` |
| `AnalyticsRoutesPlugin` | `@Plugin({name: "analytics-routes"})` | `scope.register()` | `GET /analytics/summary`, `GET /analytics/events`, `POST /analytics/events` |
| `internalPlugin` | `definePlugin(setup, "internal")` | `artifacts.bridge.ts` (`{plugin}`) | `GET /internal/ping` |
| `secureInternalPlugin` | `definePlugin(setup, "internal-secure")` | `artifacts.bridge.ts` (`{plugin}`) | Blocking middleware + `GET /internal/secure` |

Two decorated plugins are discovered by the scanner because their file name ends
with `.plugin.ts`. `internal-routes.ts` deliberately does not use that suffix:
those two functional plugins are declared in `source/artifacts.bridge.ts`, which
shows how out-of-convention plugins reach the application without a single
`app.register(...)` in `main.ts`.

`analytics-routes.ts` is also suffix-free: it is mounted only through
`AnalyticsPlugin` → `scope.register(AnalyticsRoutesPlugin)`, so it cannot be
mounted twice.

## Routes

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/status` | Controller route, observed by the telemetry plugin |
| `GET` | `/api/telemetry/summary` | Observed requests: total, average duration, statuses, recent entries |
| `GET` | `/api/analytics/summary` | Visit count, event count, per-name counters, recent events |
| `GET` | `/api/analytics/events` | Event journal, optional `name` filter and `limit` page |
| `POST` | `/api/analytics/events` | Records `{name, props}` |
| `GET` | `/api/internal/ping` | Route of the bridged functional plugin |
| `GET` | `/api/internal/secure` | Route guarded by a blocking middleware (`x-internal-token`) |
| `GET` | `/api/docs`, `/api/docs/json` | OpenAPI page and document (non-production only) |

## HTTP contract

| Request | Status | Body | Notes |
| --- | ---: | --- | --- |
| `GET /api/status` | `200` | `{"status":"ok","uptimeMs":n,"plugins":["telemetry","analytics","internal"]}` | Response carries `x-telemetry: on` |
| `GET /api/telemetry/summary` | `200` | `{"total":n,"averageMs":n,"byStatus":{"200":n,…},"recent":[…]}` | `recent` holds the last 10 entries, newest first; the summary itself is not counted yet |
| `GET /api/analytics/summary` | `200` | `{"visits":n,"events":n,"names":{"signup":n},"recentEvents":[…]}` | `visits` counts every request seen by the analytics hook |
| `GET /api/analytics/events` | `200` | `{"statusCode":200,"data":{"events":[…],"total":n,"name":null}}` | Newest first; `total` counts the matches before `limit` |
| `GET /api/analytics/events?name=signup` | `200` | `{"data":{"name":"signup",…}}` | Exact, case-sensitive name match; a blank `name` is ignored (`name: null`) |
| `GET /api/analytics/events?limit=1` | `200` | `{"data":{"events":[one],"total":n}}` | `limit` is an integer in `1..100` |
| `GET /api/analytics/events?limit=0` (also `101`, `abc`, `1.5`, empty) | `400` | `{"statusCode":400,"error":true,"message":"limit must be an integer between 1 and 100","errorCode":"VALIDATION_ERROR"}` | No `data` key on error |
| `POST /api/analytics/events` | `201` | `{"statusCode":201,"data":{"id":"<uuid>","name":"signup","props":{…},"at":"<ISO-8601>"}}` | `name` is trimmed; `props` defaults to `{}` |
| `POST /api/analytics/events` without a usable `name` | `400` | `{"statusCode":400,"error":true,"message":"name is required","errorCode":"VALIDATION_ERROR"}` | Nothing is recorded |
| `GET /api/internal/ping` | `200` | `{"pong":true,"scope":"internal","at":"<ISO-8601>"}` | Never blocked by the secure plugin |
| `GET /api/internal/secure` without `x-internal-token` | `401` | `{"statusCode":401,"error":true,"message":"x-internal-token requis","errorCode":"UNAUTHORIZED"}` | The middleware returns without calling `next()` |
| `GET /api/internal/secure` with `x-internal-token: internal-demo-token` | `200` | `{"secure":true,"scope":"internal-secure"}` | The header value must match exactly |
| Unknown path | `404` | framework envelope (`error`, `schemaVersion`, `code: "NOT_FOUND"`, `statusCode`, `message`, `docsUrl`, `requestId`) | Still observed by the hooks, and still carries `x-telemetry: on` |

Plugin-owned routes bypass controller contracts, so validation errors use the
plugin envelope `{statusCode, error, message, errorCode}`. Framework errors
(404) keep the standard envelope shown below.

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "NOT_FOUND",
  "statusCode": 404,
  "message": "Not Found",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/routing/",
  "requestId": "…"
}
```

## Try it

```bash
curl -i http://localhost:5721/api/status
# HTTP/1.1 200 OK
# x-telemetry: on
# {"status":"ok","uptimeMs":3,"plugins":["telemetry","analytics","internal"]}

curl http://localhost:5721/api/telemetry/summary
# {"total":0,"averageMs":0,"byStatus":{},"recent":[]}

curl -X POST http://localhost:5721/api/analytics/events \
  -H 'content-type: application/json' \
  -d '{"name":"signup","props":{"plan":"pro"}}'
# {"statusCode":201,"data":{"id":"…","name":"signup","props":{"plan":"pro"},"at":"2026-…"}}

curl -X POST http://localhost:5721/api/analytics/events \
  -H 'content-type: application/json' \
  -d '{"name":"login"}'
curl http://localhost:5721/api/analytics/summary
# {"visits":5,"events":2,"names":{"signup":1,"login":1},"recentEvents":[…]}

curl 'http://localhost:5721/api/analytics/events?name=signup&limit=1'
# {"statusCode":200,"data":{"events":[{"name":"signup",…}],"total":1,"name":"signup"}}

curl -i 'http://localhost:5721/api/analytics/events?limit=0'
# HTTP/1.1 400 Bad Request
# {"statusCode":400,"error":true,"message":"limit must be an integer between 1 and 100","errorCode":"VALIDATION_ERROR"}

curl -i http://localhost:5721/api/internal/secure
# HTTP/1.1 401 Unauthorized
# {"statusCode":401,"error":true,"message":"x-internal-token requis","errorCode":"UNAUTHORIZED"}

curl -i http://localhost:5721/api/internal/secure -H 'x-internal-token: internal-demo-token'
# HTTP/1.1 200 OK
# {"secure":true,"scope":"internal-secure"}
```

## What this example shows

- `source/main.ts` — builds the `Application` from `raiton.config.ts`, then
  mounts the OpenAPI plugin outside production. It registers no plugin by hand:
  decorated plugins are scanned and functional plugins are bridged.
- `source/artifacts.bridge.ts` — the local bridge. Its `{plugin: internalPlugin}`
  and `{plugin: secureInternalPlugin}` descriptors delegate to
  `application.register(...)`, so `internal-routes.ts` is mounted once even
  though it has no `.plugin.ts` suffix.
- `source/plugins/telemetry.plugin.ts` — a `@Plugin` with the three
  `PluginScope` surfaces: `addHook("onRequest" | "onResponse")`, `use(middleware)`
  and `get(path, handler)`. The service is injected with `@Inject`.
- `source/plugins/analytics.plugin.ts` — parent plugin: one global hook, then
  `scope.register(AnalyticsRoutesPlugin)`. Parent and child share router,
  middleware stack and hooks.
- `source/plugins/internal-routes.ts` — two `definePlugin(...)` plugins:
  `internalPlugin` (plain route) and `secureInternalPlugin` (blocking
  middleware plus route). Neither carries the `.plugin.ts` suffix.
- `source/analytics/analytics-routes.ts` — the sub-plugin. It parses its own
  query string and validates `limit`, because plugin routes receive the raw
  context.
- `source/analytics/analytics.service.ts` — singleton event journal and visit
  counter, both bounded to 100 entries (oldest dropped).
- `source/telemetry/telemetry.service.ts` — singleton observation journal,
  bounded to 100 entries. It wraps `reply.status` in `onRequest` to observe the
  real status, including framework `404`/`405` responses that never reach a
  handler.
- `source/controllers/status.controller.ts` — `@Controllable("/status")` with a
  single `@Get("/")`.
- `tests/plugins.test.ts` — 11 integration tests through `Application.handle`.

## Key concepts

### Discovery by suffix

`raiton.config.ts` lists `"plugin"` in `artifacts.types`. Any `*.plugin.ts`
file under `source/` is mounted at boot. A plain `.ts` file is not: that is why
`internal-routes.ts` relies on the local bridge and `analytics-routes.ts` on
composition through `scope.register`.

### `setup(scope)` is the only entry point

A decorated plugin implements `setup(scope: PluginScope)`. Everything the plugin
contributes goes through that scope. `PluginScope` exposes a shorthand only for
`GET`; use `HttpMethod.POST`/`.PUT`/… with `scope.route(method, path, handler)`
for other verbs.

### `scope.use(...)` feeds a shared pipeline

This is the subtle part of the example: a middleware registered by a plugin is
**not** scoped to that plugin's routes. It joins the middleware pipeline shared
by the whole scope, so it runs for every request. `secureInternalPlugin` must
therefore filter the path itself:

```ts
scope.use(async ({context, next}) => {
    const pathname = context.req.url.split("?")[0]
    if (!pathname.endsWith("/internal/secure")) return next()
    if (context.req.headers.get("x-internal-token") !== INTERNAL_TOKEN) {
        context.reply.status(401)
        return context.reply.send({statusCode: 401, error: true, …})
    }
    return next()
})
```

The `return next()` branch is what keeps `/internal/ping` public. A middleware
blocks a request by **not** calling `next()`.

### Hooks are observational

`onRequest` runs before route resolution and `onResponse` runs after the
middleware chain — including for `404` responses. A hook cannot stop a request;
use a middleware for that.

### Composition through `scope.register`

`AnalyticsPlugin` owns the hook that counts visits and delegates the HTTP
surface to `AnalyticsRoutesPlugin`. Because the child is registered, not
scanned, there is exactly one mount point.

### Stable identities prevent double mounting

Registering an already-mounted plugin (`app.register(TelemetryPlugin)` twice, or
`app.register(AnalyticsPlugin)` twice) is a no-op. The tests assert it by
checking that one request produces exactly one observation and one visit.

### Bounded in-memory journals

All three services cap their history at 100 entries. This keeps the demo
deterministic and memory-safe; a real deployment would persist or export the
observations.

## Tests

```bash
bun run test
```

The 11 integration tests mount everything on an in-memory `Application`:

- **Bridge** — `createApp()` syncs `raiton.config.ts`, loads
  `source/artifacts.bridge.ts`, registers the decorated plugins and the
  controller, then mounts the bridge.
- **Identity** — metadata names of the decorated plugins and of the functional
  plugin.
- **Telemetry** — `x-telemetry` header, observed request recorded with its
  status and path, average duration.
- **Analytics** — `201` creation with exact props, summary counters, visit
  counting.
- **Validation** — missing `name` rejected without recording anything.
- **Bridged mount** — `/internal/ping` payload shape, mounted by the bridge.
- **No double mount** — a second `register` produces one observation only.
- **Event journal** — newest-first ordering, `name` filter, blank name ignored,
  `limit` cap with `total` preserved, `400` for `0`, `101`, `abc`, `1.5`.
- **Blocking middleware** — `401` envelope, wrong token, exact token, and the
  unrelated `/internal/ping` route staying public.
- **Status observation** — `byStatus` counts real `200`/`400`/`404` codes, the
  `404` path is journaled, and the header is present even on a `404`.
- **No duplicate visits** — one request, one visit after a second registration.
- **Controller** — exact `/status` payload.

## Useful commands

```bash
bun raiton routes          # list registered routes
bun raiton inspect --json  # plugins, hooks and DI in the manifest
bun raiton hooks list --json
bun raiton hooks check --json
```

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| A plugin route answers `404` | The file does not end with `.plugin.ts` and is not declared in `artifacts.bridge.ts` |
| A middleware blocks unrelated routes | `scope.use` is global to the scope: filter the pathname and call `next()` |
| `x-telemetry` missing | The telemetry plugin was not mounted, or the response never went through the pipeline |
| `limit must be an integer between 1 and 100` | Query values are strings: pass an integer in `1..100` |
| `401` on `/internal/secure` | Missing or wrong `x-internal-token` (expected `internal-demo-token`) |

## Next steps

- [`12-mcp`](../12-mcp) — exposing tools over the Model Context Protocol.
- [`30-hooks`](../30-hooks) — controller hooks (`@Before`, `@Around`, …).
