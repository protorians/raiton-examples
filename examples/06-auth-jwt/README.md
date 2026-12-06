# 06 — Auth JWT

**English** | [Français](./README.fr.md)

Opt-in authentication with an HS256 JWT strategy, roles, scopes, a public
route, an optional-authentication route and a curated claims view.

- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5716`, global prefix `/api`

## Prepare the environment

```bash
cp .env.example .env
bun install              # from the repository root
bun run dev:auth         # from the repository root
# or
cd examples/06-auth-jwt && bun run dev
```

The server listens on **http://localhost:5716** with the `/api` prefix. The
secret is read from `AUTH_JWT_SECRET` (`JWT_SECRET_ENV` in
`source/auth/auth.constants.ts`); `raiton.config.ts` pins the strategy to
`HS256`, issuer `raiton-examples` and audience `raiton-examples-api`. In
production, use an identity provider and prefer RS256/JWKS.

## Generate a demo token

```bash
bun run token           # member, no scope
bun run token admin     # admin, scope reports:read
```

The script signs a token with `AUTH_JWT_SECRET`, `sub` `user_member` /
`user_admin`, the matching `roles`, an optional `scopes` array, the configured
issuer/audience and a one-hour `exp`.

## Routes

| Method | Path | Policy |
| --- | --- | --- |
| `GET` | `/api/auth/public` | Public (`@Public`) |
| `GET` | `/api/auth/me` | JWT required |
| `GET` | `/api/auth/admin` | JWT + role `admin` |
| `GET` | `/api/auth/reports` | JWT + scope `reports:read` |
| `GET` | `/api/auth/audit` | JWT + roles `admin` **and** `auditor` + scope `reports:read` |
| `GET` | `/api/auth/claims` | JWT, returns curated claims |
| `GET` | `/api/auth/optional` | JWT optional |

## HTTP contract

### Success payloads

| Request | Status | Body |
| --- | ---: | --- |
| `GET /api/auth/public` | `200` | `{"message":"Cette route ne demande aucun token"}` |
| `GET /api/auth/me` + member token | `200` | `{"id":"user_member","strategy":"jwt","roles":["member"],"scopes":[]}` |
| `GET /api/auth/me` + admin token | `200` | `{"id":"user_admin","strategy":"jwt","roles":["admin"],"scopes":["reports:read"]}` |
| `GET /api/auth/admin` + admin token | `200` | `{"message":"Réservé aux administrateurs","user":{…}}` |
| `GET /api/auth/reports` + admin token | `200` | `{"message":"Rapports accessibles","user":{…}}` |
| `GET /api/auth/audit` + `admin` + `auditor` + scope | `200` | `{"message":"Journal d'audit accessible","user":{"roles":["auditor","admin"],…}}` |
| `GET /api/auth/claims` | `200` | `{"id":"user_claims","issuer":"raiton-examples","audience":"raiton-examples-api","issuedAt":<epoch>,"expiresAt":<epoch>}` |
| `GET /api/auth/optional` without token | `200` | `{"authenticated":false,"user":null}` |
| `GET /api/auth/optional` + token | `200` | `{"authenticated":true,"user":{…}}` |

### `401` — credential problems

Every `401` carries `code: "UNAUTHENTICATED"`, the authentication docs URL and
`WWW-Authenticate: Bearer realm="raiton"`.

| Request | `message` | Cause |
| --- | --- | --- |
| no `Authorization` header, or `Bearer ` with an empty token | `Authentication required` | credential missing |
| syntactically invalid token (`token-invalide`, `a.b`, `a.b.c`, `...`) | `Malformed credentials` | not a decodable JWS |
| wrong signature, wrong `iss`, wrong `aud`, wrong `alg` | `Invalid credentials` | verification failed |
| correctly signed but past `exp` | `Credentials expired` | token expired |

### `403` — insufficient rights

A valid token with the wrong roles or scopes gets `code: "FORBIDDEN"`, message
`Insufficient permissions`, and **no** `WWW-Authenticate` header (credentials
are fine, permissions are not).

| Request | Status | Why |
| --- | ---: | --- |
| `/api/auth/admin` with a `member` token, or roles `["Admin"]` | `403` | role match is exact and case-sensitive |
| `/api/auth/reports` with scope `reports:read:all` | `403` | no prefix matching |
| `/api/auth/reports` with `scopes: ["reports:read other"]` | `403` | a single string is one scope, not two |
| `/api/auth/audit` with `admin` + scope but without `auditor` | `403` | roles are combined with **AND** |
| `/api/auth/audit` with `admin` + `auditor` but no scope | `403` | scopes are required too |
| `/api/auth/audit` with only `auditor` + scope | `403` | both roles are required |

### Route-level exceptions

- `@Public()` skips authentication completely: `/api/auth/public` answers `200`
  even with an invalid token, because the token is never parsed.
- `@Authenticate({strategies: ["jwt"], optional: true})` only relaxes the
  *missing* credential case. A **present but malformed** token still answers
  `401 Malformed credentials`.

### Claims

`/api/auth/claims` exposes a curated view of the verified payload:
`id` (`sub`), `issuer` (`iss`), `audience` (`aud`), `issuedAt` (`iat`) and
`expiresAt` (`exp`). Roles, scopes and the raw token/signature are never
returned.

## Try it

```bash
TOKEN=$(bun run token)
ADMIN=$(bun run token admin)

curl http://localhost:5716/api/auth/public
# {"message":"Cette route ne demande aucun token"}

curl -i http://localhost:5716/api/auth/me
# HTTP/1.1 401 Unauthorized
# www-authenticate: Bearer realm="raiton"
# {"error":true,…,"code":"UNAUTHENTICATED","message":"Authentication required",…}

curl -H "authorization: Bearer $TOKEN" http://localhost:5716/api/auth/me
# {"id":"user_member","strategy":"jwt","roles":["member"],"scopes":[]}

curl -i -H "authorization: Bearer $TOKEN" http://localhost:5716/api/auth/admin
# HTTP/1.1 403 Forbidden
# {"error":true,…,"code":"FORBIDDEN","message":"Insufficient permissions",…}

curl -H "authorization: Bearer $ADMIN" http://localhost:5716/api/auth/admin
curl -H "authorization: Bearer $ADMIN" http://localhost:5716/api/auth/reports
# both 200

curl -i -H "authorization: Bearer $ADMIN" http://localhost:5716/api/auth/audit
# 403: `auditor` is missing

curl -i -H "authorization: Bearer nope" http://localhost:5716/api/auth/me
# 401 "Malformed credentials"
curl -i -H "authorization: Bearer nope" http://localhost:5716/api/auth/public
# 200: @Public() never reads the token

curl http://localhost:5716/api/auth/optional
# {"authenticated":false,"user":null}
curl -i -H "authorization: Bearer nope" http://localhost:5716/api/auth/optional
# 401 "Malformed credentials"

curl -H "authorization: Bearer $ADMIN" http://localhost:5716/api/auth/claims
# {"id":"user_admin","issuer":"raiton-examples","audience":"raiton-examples-api","issuedAt":…,"expiresAt":…}
```

## What this example shows

- `source/main.ts` — bootstrap: `Application` from `raiton.config.ts`
  (port `5716`, prefix `/api`, `auth.enabled`, `defaultStrategy: "jwt"`), plus
  the OpenAPI plugin outside production.
- `source/auth/auth.constants.ts` — `JWT_SECRET_ENV`, `JWT_ISSUER`,
  `JWT_AUDIENCE`, shared by the config, the demo signer and the tests.
- `source/auth/demo-token.ts` — `signDemoToken({sub, roles, scopes, ttlSec})`:
  HS256 signing with `node:crypto`, so the example runs without an external
  identity provider.
- `source/controllers/auth.controller.ts` — `@Authenticate("jwt")` on the
  class, `@Public()` on one method, `@Roles` / `@Scopes` / combined policies,
  `@CurrentUser()` and the curated `/claims` view.
- `tests/auth.test.ts` — 13 integration tests; `AuthManager` and the JWT
  strategy are configured in memory in `beforeAll`, so no server and no
  provider are needed.

## Key concepts

### Authentication is opt-in

Nothing is protected unless `@Authenticate` says so (class or method).
`@Public()` carves an exception out of an authenticated controller instead of
moving the route elsewhere.

### Roles and scopes are exact

`raiton.config.ts` sets `roles.match: "exact"` and `scopes.match: "exact"`.
`Admin` is not `admin`, `reports:read:all` is not `reports:read`, and the
declared separator applies to claims that are already strings — a JWT should
carry arrays.

### Combining policies

`@Roles("admin", "auditor")` requires **all** listed roles; `@Scopes` requires
all listed scopes; the two decorators are combined with AND. One missing role
is a `403`, even with a valid token and the right scope.

### Distinct failure codes

The framework separates missing (`Authentication required`), malformed
(`Malformed credentials`), invalid (`Invalid credentials`) and expired
(`Credentials expired`) credentials, all under `code: "UNAUTHENTICATED"`, and
reserves `FORBIDDEN` for authentic-but-unauthorised callers. Clients can branch
on the message without parsing prose.

### Claims without leakage

`@CurrentUser()` exposes the verified principal, including
`attributes` (the decoded payload). The handler chooses which claims to return:
`/claims` never echoes the token, the signature or unrelated claims.

## Tests

```bash
bun run test
```

The suite is granular on purpose:

- **Public and optional** — public route ignores a bad token; optional returns
  `{authenticated:false,user:null}`, accepts a valid token and still rejects a
  malformed one.
- **Verification** — missing token with the exact challenge, `sub`/roles/scopes
  payload, role/scope order preserved, expired token, malformed shapes,
  wrong signature / issuer / audience / algorithm.
- **Policies** — exact role match, exact scope match, unsplit string scope,
  `/audit` AND semantics (admin only, no scope, auditor only, full).
- **Status separation** — `403` without `WWW-Authenticate`, `401` with it, a
  token without roles and scopes.
- **Claims** — exact key set, numeric `issuedAt` / `expiresAt`, and expired
  claims rejected even though they are readable.

## Useful commands

```bash
bun run token             # member token
bun run token admin       # admin token with reports:read
bun raiton routes         # list the compiled routes
bun raiton doctor         # check the project configuration
```

## Next steps

- [`05-middleware-guards`](../05-middleware-guards) — the hand-written
  equivalent of this example, without JWT.
- [`07-auth-module`](../07-auth-module) — the packaged auth module and its
  session flows.
