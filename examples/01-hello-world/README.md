# 01 — Hello world

**English** | [Français](./README.fr.md)

The smallest useful Raiton project: one `Application`, one controller discovered
by the scanner, and a couple of manually declared routes. Use it as a smoke test
for your toolchain before moving to routing, validation or dependency injection.

- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5711`, global prefix `/api`

## Run

```bash
bun install            # from the repository root
bun run dev:hello      # from the repository root
# or
cd examples/01-hello-world && bun run dev
```

The server listens on **http://localhost:5711** with the `/api` prefix. Open
<http://localhost:5711/api/docs> in development to browse the generated OpenAPI
page.

## Routes

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/hello` | Default greeting, validated by an output contract |
| `GET` | `/api/hello/:name` | Personalised greeting; the path segment is passed as a string |
| `GET` | `/api/ping` | Manual route returning a timestamp |
| `GET` | `/api/health` | Manual health route with uptime and runtime name |
| `GET` | `/api/docs` | OpenAPI documentation page (non-production only) |
| `GET` | `/api/docs/json` | Raw OpenAPI document (non-production only) |

## HTTP contract

| Request | Status | Body | Notes |
| --- | ---: | --- | --- |
| `GET /api/hello` | `200` | `{"message":"Hello from Raiton"}` | `name` is absent, not `null` |
| `GET /api/hello/` | `200` | same as above | A trailing slash is accepted |
| `GET /api/hello/Ada` | `200` | `{"message":"Hello, Ada !","name":"Ada"}` | Segment echoed verbatim |
| `GET /api/hello/Ada%20Lovelace` | `200` | `{"name":"Ada%20Lovelace",…}` | Segments are **not** URL-decoded |
| `GET /api/hello/Ada/extra` | `404` | error envelope, `code: "NOT_FOUND"` | The route only matches one segment |
| `POST /api/hello` | `405` | `code: "METHOD_NOT_ALLOWED"`, `allowed: ["GET"]` | `HEAD` is not served implicitly either |
| `GET /api/ping` | `200` | `{"pong":true,"timestamp":"<ISO-8601>"}` | Query string ignored |
| `GET /api/health` | `200` | `{"status":"ok","uptimeSeconds":n,"runtime":"bun"}` | Uptime is monotonically non-decreasing |

Every framework error uses the same envelope:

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
curl http://localhost:5711/api/hello
# {"message":"Hello from Raiton"}

curl http://localhost:5711/api/hello/Ada
# {"message":"Hello, Ada !","name":"Ada"}

curl http://localhost:5711/api/hello/user-42
# {"message":"Hello, user-42 !","name":"user-42"}

curl http://localhost:5711/api/ping
# {"pong":true,"timestamp":"2026-..."}

curl http://localhost:5711/api/health
# {"status":"ok","uptimeSeconds":1,"runtime":"bun"}

# Same route, trailing slash tolerated
curl http://localhost:5711/api/hello/
# {"message":"Hello from Raiton"}

# Path segments are raw: the percent-encoding is preserved
curl http://localhost:5711/api/hello/Ada%20Lovelace
# {"message":"Hello, Ada%20Lovelace !","name":"Ada%20Lovelace"}

# Unknown route: structured 404
curl -i http://localhost:5711/api/nope
# HTTP/1.1 404 Not Found
# {"error":true,…,"code":"NOT_FOUND","statusCode":404,…}

# Known path, wrong method: 405 with the allowed verbs
curl -i -X POST http://localhost:5711/api/hello
# HTTP/1.1 405 Method Not Allowed
# {"error":true,…,"code":"METHOD_NOT_ALLOWED",…,"allowed":["GET"]}

# OpenAPI document (development only)
curl -s http://localhost:5711/api/docs/json | jq '.paths | keys'
# ["/hello/", "/hello/:name"]
```

## What this example shows

- `source/main.ts` — bootstrap: builds the `Application` from `raiton.config.ts`,
  registers the OpenAPI plugin in development and hands the app to the
  `ThreadInterface`. The plugin is skipped when `NODE_ENV=production`.
- `source/controllers/hello.controller.ts` — `@Controllable("/hello")` plus
  `@Get`, `@Param` and an `@Output` contract. The `GreetingSchema` is reused for
  TypeScript inference, development-time validation and OpenAPI generation.
  `@ApiTags`, `@ApiOperation` and `@ApiOkResponse` add documentation metadata
  without changing routing.
- `source/routes.ts` — raw `app.get(...)` routes for infrastructure endpoints.
  They show that a controller is convenient, not mandatory, and that a manual
  handler receives the raw request context.
- `tests/hello.test.ts` — 17 integration tests through `Application.handle`.
  They never open a port, so they are fast and deterministic.

## Key concepts

### Controller discovery

Raiton scans `source/` for files whose suffix matches a known artifact
(`.controller.ts`, `.service.ts`, `.repository.ts`, `.dto.ts`, `.mcp.ts`, …).
Adding a new `*.controller.ts` file is enough; no manual mounting call is needed.

### Output contracts

`@Output(GreetingSchema)` is not only documentation. In development, Raiton
validates the returned value and reports `OUTPUT_VALIDATION_ERROR` when the
handler drifts from its schema.

### Raw path segments

`@Param("name")` returns the segment exactly as matched by the router. Raiton
does not percent-decode it, so `/hello/Ada%20Lovelace` produces the literal
string `Ada%20Lovelace`. Decode explicitly when the value represents user data.

### One segment per parameter

`/hello/:name` matches exactly one non-empty segment. `/hello/Ada/extra` does
not match it, and falls through to the framework `404` handler.

### Method routing

A path can exist for one verb and not another. `POST /api/hello` answers `405`
with an `allowed` array and a `hint`; `HEAD` is not derived automatically from
`GET`, so it also answers `405` here.

### Error envelope

Framework errors (404, 405, validation, …) share one JSON shape: `error`,
`schemaVersion`, `code`, `statusCode`, `message`, `docsUrl` and `requestId`.
The `code` is stable and meant for machines; `message` is human-oriented.

### Manual versus compiled routes

`@Controllable` controllers are compiled from decorators. Manual routes are
registered directly on the `Application`. Both end up in the same router and
share middleware, error handling and OpenAPI output.

### OpenAPI metadata

The OpenAPI plugin reads `@Output` schemas plus `@ApiTags`, `@ApiOperation` and
`@ApiResponse`. In this example the document exposes `/hello/` and
`/hello/:name`, a `hello` tag, and a `200` schema whose only required property
is `message`.

## Tests

```bash
bun run test
```

The suite is granular on purpose:

- **Greeting** — exact payload, absence of the optional `name`, trailing slash,
  ignored query string.
- **Path parameter** — plain segment, digits/hyphens, raw percent-encoding,
  deeper paths rejected with `404`.
- **Errors** — full `404` envelope, `405` with `allowed` and `hint`, explicit
  `HEAD` rejection.
- **Manual routes** — exact key sets, ISO timestamp round-trip, ignored query
  string, monotonic uptime.
- **OpenAPI** — plugin absent in production mode, `text/html` page, `json`
  endpoint, documented paths, tag, summary and output schema.

## Useful commands

```bash
bun raiton routes        # list the compiled routes
bun raiton inspect --json # inspect artifacts and metadata
bun raiton doctor        # check the project configuration
```

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `404` on every route | Wrong prefix: routes live under `/api` |
| `405` on a route that works in the browser | A non-`GET` verb (or `HEAD`) hit a `GET`-only path |
| `OUTPUT_VALIDATION_ERROR` | The handler returns a value that does not match `GreetingSchema` |
| `%20` kept in the response | Expected: path segments are not URL-decoded |
| Docs page disabled | `NODE_ENV=production`; the OpenAPI plugin is only registered outside production |

## Next steps

- [`02-routing`](../02-routing) — parameters, query strings, bodies and HTTP
  status codes.
- [`03-dependency-injection`](../03-dependency-injection) — services, lifetimes
  and lifecycle hooks.
