# 05 — Middleware & guards

**English** | [Français](./README.fr.md)

Intercept requests, share state through `context.state`, protect a whole
controller with a middleware and a single route with a named guard — while
keeping observability headers on every response, including failures.

- Framework: `raiton` `6.23.2-beta.51`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5715`, global prefix `/api`

## Run

```bash
bun install              # from the repository root
bun run dev:middleware   # from the repository root
# or
cd examples/05-middleware-guards && bun run dev
```

The server listens on **http://localhost:5715** with the `/api` prefix.

## Routes

| Method | Path | Protection | Handler |
| --- | --- | --- | --- |
| `GET` | `/api/public` | Global middleware only | `PublicController.open` |
| `GET` | `/api/public/protected` | Method-level `@Middleware(demoAuth)` | `protectedResource` |
| `GET` | `/api/admin/profile` | Class-level `@Middleware(demoAuth)` | `profile` |
| `GET` | `/api/admin/dashboard` | Class middleware + `createGuardDecoration(adminOnly)` | `dashboard` |

## HTTP contract

### Observability headers

`requestContext` (mounted by the local bridge `source/artifacts.bridge.ts`)
measures the request and resolves a request identifier before handing over to
`next()`. A `try/finally` writes both headers **whatever the outcome**: success,
`401`, `403`, framework `404` or `405`.

| Header | Value |
| --- | --- |
| `x-request-id` | The client identifier when it matches `^[A-Za-z0-9._:+\/-]{1,128}$`; otherwise the framework-generated id (e.g. `mxavdhzc-1-rjv8tiiz`) |
| `x-response-time` | Integer milliseconds followed by `ms`, e.g. `2ms` |

| Request | `x-request-id` in response |
| --- | --- |
| `x-request-id: trace-123` | `trace-123` (echoed) |
| `x-request-id: A.b_c:d+e/f-1` | echoed (dots, underscores, colons, `+`, `/`, `-` allowed) |
| `x-request-id: bad id!` | replaced by a generated id (space and `!` are outside the set) |
| `x-request-id: <129 chars>` | replaced by a generated id (128 max) |
| no header | a fresh generated id, different on each request |

### Demo authentication (`demoAuth`)

The token is deliberately fake; the role comes from an `x-user-role` header.
Three distinct refusals, all `401`, with different codes:

| Request | Status | `errorCode` | `message` |
| --- | ---: | --- | --- |
| no `Authorization` | `401` | `UNAUTHORIZED` | `Authentification requise` |
| `Authorization: Basic demo` | `401` | `UNAUTHORIZED` | `Authentification requise` |
| `Authorization: bearer demo` | `401` | `UNAUTHORIZED` | `Authentification requise` |
| `Authorization: Bearer` / `Bearer ` / `Bearer    ` | `401` | `UNAUTHORIZED` | `Authentification requise` |
| `Authorization: Bearer nope` | `401` | `INVALID_TOKEN` | `Jeton de démonstration invalide` |
| `Authorization: Bearer demo` | `200` | — | — |
| `Authorization: Bearer  demo  ` | `200` | — | token is trimmed |

The scheme comparison is case-sensitive and requires the literal `Bearer `
prefix. This example does **not** send `WWW-Authenticate`: failures are plain
`HttpException`s, unlike the auth plugin in
[`06-auth-jwt`](../06-auth-jwt).

When the token is valid, the middleware stores
`{id:"user_demo", role:"admin"|"member"}` in `context.state.user` and in
`request.user`, then calls `next()`.

### Role whitelist

`x-user-role` is a whitelist, never a passthrough: only the exact value
`admin` grants the role; `Admin`, `ADMIN`, `administrator`, an empty value or a
missing header all resolve to `member`.

### Route payloads

| Request | Status | Body |
| --- | ---: | --- |
| `GET /api/public` | `200` | `{"message":"Accessible sans authentification"}` (even with a bogus `Authorization`) |
| `GET /api/public/protected` + token | `200` | `{"message":"Protégé par un middleware de route","user":{"id":"user_demo","role":"member"}}` |
| `GET /api/admin/profile` + token | `200` | `{"user":{"id":"user_demo","role":"member"}}` |
| `GET /api/admin/profile` + token + `x-user-role: admin` | `200` | `{"user":{"id":"user_demo","role":"admin"}}` |
| `GET /api/admin/dashboard` + token | `403` | `errorCode: "FORBIDDEN"`, message `Accès réservé aux administrateurs` |
| `GET /api/admin/dashboard` + token + `x-user-role: admin` | `200` | `{"message":"Bienvenue dans le tableau de bord","user":{"id":"user_demo","role":"admin"}}` |

### Ordering

The class middleware runs before method guards: a forged
`x-user-role: admin` **without** a token answers `401 UNAUTHORIZED`, and with an
unknown token it answers `401 INVALID_TOKEN` — never `200` and never `403`.

Framework errors keep their usual envelope; `POST /api/public` (only `GET` is
registered) answers `405 METHOD_NOT_ALLOWED`, an unknown path answers `404
NOT_FOUND`, and both still carry the observability headers.

## Try it

```bash
# Public route: watch the x-request-id / x-response-time headers
curl -i http://localhost:5715/api/public
# HTTP/1.1 200 OK
# x-request-id: …
# x-response-time: 1ms

# Reuse a client identifier
curl -i -H 'x-request-id: trace-123' http://localhost:5715/api/public

# Protected method route
curl -i http://localhost:5715/api/public/protected
# HTTP/1.1 401 Unauthorized
curl -i -H 'authorization: Bearer demo' http://localhost:5715/api/public/protected
# HTTP/1.1 200 OK

# Unknown token gets a distinct code
curl -i -H 'authorization: Bearer nope' http://localhost:5715/api/admin/profile
# {"error":true,…,"code":"INVALID_TOKEN","errorCode":"INVALID_TOKEN",…}

# Member versus admin on the guarded dashboard
curl -i -H 'authorization: Bearer demo' http://localhost:5715/api/admin/dashboard
# HTTP/1.1 403 Forbidden
curl -i -H 'authorization: Bearer demo' -H 'x-user-role: admin' \
     http://localhost:5715/api/admin/dashboard
# HTTP/1.1 200 OK

# The whitelist is exact: `Admin` is downgraded to member
curl -H 'authorization: Bearer demo' -H 'x-user-role: Admin' \
     http://localhost:5715/api/admin/profile
# {"user":{"id":"user_demo","role":"member"}}

# A forged role cannot bypass authentication
curl -i -H 'x-user-role: admin' http://localhost:5715/api/admin/dashboard
# HTTP/1.1 401 Unauthorized
```

> The token and the role are **fictitious**: this example isolates the
> middleware mechanism. For real authentication, see
> [`06-auth-jwt`](../06-auth-jwt).

## What this example shows

- `source/main.ts` — bootstrap: `Application` from `raiton.config.ts`
  (port `5715`, prefix `/api`), then the OpenAPI plugin outside production. No
  middleware is registered by hand.
- `source/artifacts.bridge.ts` — local bridge: the `{middleware: requestContext}`
  descriptor adds the global middleware. `raiton.config.ts` points
  `artifacts.bridge` at this file; the tests mount the same bridge through
  `BridgeLoader`.
- `source/middleware/request-context.middleware.ts` — global middleware:
  reuses `context.state.requestId` when the framework already resolved one,
  times the request and writes `x-request-id` / `x-response-time` in a
  `finally` block.
- `source/middleware/demo-auth.middleware.ts` — demo authentication: scheme
  check, empty-token check, `DEMO_TOKEN` comparison, role whitelist, then
  `context.state.user` and `request.user`.
- `source/guards/admin.guard.ts` — `adminOnly` guard (`{name, handler}`). It
  returns `true` to allow and throws `HttpException(…, 403, "FORBIDDEN")` to
  stop the chain.
- `source/controllers/public.controller.ts` — an open route and a route
  protected only by `@Middleware(demoAuth)`.
- `source/controllers/admin.controller.ts` — class-level `@Middleware(demoAuth)`
  plus `@createGuardDecoration(adminOnly)` on a single method.
- `tests/middleware.test.ts` — 13 integration tests through
  `Application.handle`.

## Key concepts

### Global versus class versus method middleware

The bridged `requestContext` middleware runs for every request. `@Middleware` on
a controller applies to all its routes; on a method it applies to that route
only. `demoAuth` is used both ways without duplication.

### `context.state`

Middleware, guard and handler share the same per-request state object. Storing
the user there (and on `request.user` for `@Req()`) is what lets the guard read
`context.state.user?.role`.

### Guards stop the chain

A guard that returns `false` would let routing continue; this example throws an
`HttpException` instead, so the route handler never runs and the response is a
predictable `403` envelope.

### Headers survive failures

Writing headers after `await next()` without `try/finally` would lose them on
`401`/`403`. The `finally` guarantees that logs and clients can always
correlate a failure with its request id.

### Correlation, not regeneration

The middleware never invents a second identifier when the framework already
produced one, and it trusts a client `x-request-id` only when it matches a
conservative character set and length.

## Tests

```bash
bun run test
```

The suite is granular on purpose:

- **Bridge** — `createApp()` syncs `raiton.config.ts`, loads
  `source/artifacts.bridge.ts`, mounts the hooks, compiles the controllers and
  then mounts the bridge, exactly like the runtime.
- **Request context** — exact payload, header shapes, valid client id reuse
  (simple and complex), invalid and over-long ids replaced, unique ids per
  request, headers present on `401`, `403`, `404` and `405`.
- **Authentication** — missing header, wrong scheme, lowercase scheme, empty
  tokens, unknown token code/message, accepted token with extra spaces.
- **Scope of protection** — `/public` stays open with a bogus token, the
  method-level route refuses without a token and accepts with one.
- **Guards** — member `403`, admin `200`, role whitelist (`Admin`, `ADMIN`,
  `administrator`, empty), middleware-before-guard ordering.

## Next steps

- [`06-auth-jwt`](../06-auth-jwt) — replace the fake token with a real JWT
  strategy, roles and scopes.
- [`30-hooks`](../30-hooks) — observe requests without rewriting handlers.
