# 33 — Gateway

**English** | [Français](./README.fr.md)

Secure microservice gateway with **`@raiton/gateway`**: the Bolt is mounted by
the Raiton Artifact Bridge from `package.json#raiton.artifacts`, then wired to
an in-memory registry, edge routing, deny-overrides policies, service identity,
fail-closed audit and route simulation.

- Package: `@raiton/gateway` `^0.1.0-beta.1`
- Framework: `raiton` `6.23.2-beta.51`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5735`, global prefix `/api`

The example opens no network connection and uses no database: upstream calls
go through a deterministic in-memory `GatewayTransport`, and hostnames resolve
through a fake `resolveHost`.

## Run

```bash
# From this directory (examples/33-gateway)
bun install
cp .env.example .env     # GATEWAY_TOKEN_SECRET must be at least 32 characters
bun run dev
# http://localhost:5735/api/gateway-demo/overview
```

From the repository root, use the `dev:gateway` wrapper:

```bash
bun run dev:gateway
```

`GATEWAY_TOKEN_SECRET` is required when `identity`, `edge` or `service` is
active. The value in `.env.example` is a development placeholder only; never
commit a real secret.

## Demo dataset

The first request to any `/api/gateway-demo/*` route seeds the in-memory
adapter once per kernel. Concurrent requests share the same seed promise; no
duplicate service, route or policy is created.

| Entity | Value |
| --- | --- |
| Service | `orders`, contract `1.0.0`, endpoint `http://orders.internal`, capability `orders:read` |
| Service identity | Active hashed credential created once for `orders`; the plaintext credential is discarded immediately |
| Consumers | `consumer-1` (Demo storefront) and `consumer-2` (Demo limited client) |
| Policy | `orders-read` — effect `allow`, caller `consumer-1`, required scope `orders:read`, method `GET`, strips `x-internal-token`, injects `x-gateway-demo: orders` |
| Route | `orders-edge` — mode `edge`, `GET /orders/*`, rewrite `replacePrefix: "/v1"`, contract range `^1.0.0` |
| Revision | Revision `1`, published and immutable, checksum computed by the Bolt |

The host request context is `GATEWAY_TOKEN_SECRET` from the environment. The
overview endpoint exposes metadata only (service, identity id/key id/prefix,
consumers, policy, route, revision checksum), never a secret or credential.

## Demo principals

`authenticate` maps explicit placeholder bearer tokens to principals. These
tokens are public demo values, not credentials.

| Bearer token | Principal | Scopes | Edge outcome on `GET /orders/42` |
| --- | --- | --- | --- |
| `demo-consumer` | `consumer-1` | `orders:read` | `200` via the `orders` upstream |
| `demo-readonly` | `consumer-1` | none | `403 GATEWAY_TOKEN_SCOPE` |
| `demo-outsider` | `consumer-2` | `orders:read` | `403 GATEWAY_POLICY_DENIED` |
| `demo-admin` | `demo-admin` | `gateway:admin` | Control plane only (not a consumer caller) |

A missing or unknown token is refused with `401 GATEWAY_CREDENTIAL_INVALID`; an
unknown path or method is refused with `404 GATEWAY_ROUTE_NOT_FOUND`. Every
decision, allowed or denied, is written to the audit log before responding.

## Routes

### Host surface (`source/controllers/gateway-demo.controller.ts`)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/gateway-demo/overview` | Health report, capabilities, seeded entities, demo principals, last upstream calls and spans |
| `POST` | `/api/gateway-demo/edge` | Run one edge request through `kernel.edge.handle` (body: `{method?, path?, host?, token?, headers?}`) |
| `POST` | `/api/gateway-demo/simulate` | Simulate routing and authorization without touching the upstream (body: `{mode?, path?, method?, host?, caller?, scopes?}`) |
| `POST` | `/api/gateway-demo/token` | Issue and verify a short-lived signed service token (body: `{audience?, scopes?}`) |
| `GET` | `/api/gateway-demo/audit` | Recent gateway decisions, newest first, merged from audit records and decision logs |

### Bolt control plane (mounted from `@raiton/gateway/source/artifacts.ts`)

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/gateway/health` | Kernel health report (public, no admin scope required) |
| `GET` | `/api/gateway/services` | Service registry |
| `GET` | `/api/gateway/routes` | Edge and service routes |
| `GET` | `/api/gateway/policies` | Authorization policies |
| `GET` | `/api/gateway/revisions` | Published configuration revisions |
| `GET` | `/api/gateway/audit` | Audit records |
| `POST` | `/api/gateway/simulate` | Route simulation through the CQRS handler |

Every control-plane route except `/health` is fail-closed: send
`x-raiton-scopes: gateway:admin` and `x-actor-id: demo-admin`, otherwise the
response is `403 GATEWAY_CONTROL_PLANE_UNAUTHORIZED`.

```bash
curl http://localhost:5735/api/gateway/health

curl -H 'x-raiton-scopes: gateway:admin' -H 'x-actor-id: demo-admin' \
  http://localhost:5735/api/gateway/services

curl -X POST http://localhost:5735/api/gateway-demo/edge \
  -H 'content-type: application/json' \
  -d '{"token":"demo-consumer","path":"/orders/42"}'

curl -X POST http://localhost:5735/api/gateway-demo/edge \
  -H 'content-type: application/json' \
  -d '{"token":"demo-readonly","path":"/orders/42"}'
```

`POST /api/gateway-demo/edge` returns `{allowed: true, status, headers, body}`
on success and `{allowed: false, code, status, details}` on a gateway refusal.
The host controller drives `kernel.edge.handle` with an explicit path starting
at `/orders`; the published `0.1.0-beta.1` edge proxy controller derives its
upstream path from `req.url`, which also contains the `/api/edge` mount prefix.

## How it is wired

| File | Role |
| --- | --- |
| `source/gateway/demo.ts` | Demo hooks (`authorizeControlPlane`, `authenticate`, `recordSpan`), in-memory `GatewayTransport`, fake `resolveHost`, idempotent seed |
| `source/controllers/gateway-demo.controller.ts` | Conventional controller exposing overview, edge, simulate, token and audit |
| `source/main.ts` | Bootstraps the application; registers no gateway plugin or controller by hand |
| `raiton.config.ts` | Port, global prefix, package bridge allowlist, `gateway.module`, hooks, transport and resolver |
| `package.json` | Declares the published `@raiton/gateway` dependency |

`raiton.config.ts` narrows package discovery to the Bolt:

```ts
artifacts: {
    packages: true,
    packageAllowlist: ["@raiton/gateway"],
},
gateway: {
    module: {
        capabilities: [
            "foundation", "registry", "routing", "identity",
            "policies", "edge", "resilience", "observability",
        ],
        environment: "default",
        role: "all",
        admin: {scope: "gateway:admin"},
        tokens: {secretEnv: "GATEWAY_TOKEN_SECRET"},
        ssrf: {allowPrivate: true, allowLoopback: false, blockMetadata: true},
    },
    hooks: demoGatewayHooks,
    transport: demoGatewayTransport,
    resolveHost: demoResolveHost,
},
```

`@raiton/gateway` declares `package.json#raiton.artifacts` pointing at
`./source/artifacts.ts`, so the Artifact Bridge discovers and mounts
`GatewayPlugin` and its control-plane controllers. The plugin reads
`gateway.module`, `gateway.hooks`, `gateway.transport` and
`gateway.resolveHost`; mounting is idempotent.

### Hooks and transport

- `authorizeControlPlane` accepts actors whose scopes include `gateway:admin`.
- `authenticate` maps the demo bearer tokens to consumers or the admin actor;
  unknown tokens return `null`, which the edge turns into
  `GATEWAY_CREDENTIAL_INVALID`.
- `recordSpan` keeps the last 50 request spans in memory (no headers, no body).
- `DemoGatewayTransport` answers `GET /health` and `GET /v1/:id` with a
  deterministic JSON order. It records the method, URL, header **names** only
  and whether `x-raiton-gateway-context` is present; header values are never
  stored or returned.
- `resolveHost` returns `10.0.0.5` for every hostname. `ssrf.allowPrivate` is
  true in this development example; loopback and cloud metadata hosts stay
  blocked.

On each allowed edge request, the gateway strips credential headers
(`authorization`, `cookie`, `x-raiton-service-credential`), strips spoofed
identity headers (`x-user-id`, `x-service-id`, `x-scopes`, `x-tenant-id`),
applies the policy header rules, signs a short-lived `x-raiton-gateway-context`
token and records an `allow` audit entry. Refusals are recorded as `deny` with
their stable `GATEWAY_*` code. If the audit store is unavailable, the request
is refused fail-closed.

## Tests

```bash
bun test
```

The suite covers:

- package discovery and plugin/controller mounting through
  `package.json#raiton.artifacts` with no manual `app.register`;
- control-plane health, authorization and fail-closed refusal without
  `gateway:admin`;
- idempotent seeding of the service, identity, consumers, policy, route and
  published revision;
- an allowed edge request: rewrite, header hygiene, context token, audit record
  and span;
- denied edge requests: missing scope, policy denial, missing/invalid
  credential, unknown route or method;
- route simulation allowed, missing scope and unknown route;
- service token issuance and verification, including audience rejection and
  absence of the signing secret.

No real credential, network call or database is used.

## Notes

- `bun run dev` and `bun test` work with the TypeScript sources published by
  the Bolt. `bun raiton build` can stay blocked while modules are consumed as
  TypeScript from `node_modules` (see the repository root README).
- The in-memory adapter and demo hooks are development-only. In production,
  provide a persistent `GatewayAdapter`, delegate `authenticate` and
  `authorizeControlPlane` to `@raiton/auth`, and set a strong
  `GATEWAY_TOKEN_SECRET`.
- See the `@raiton/gateway` README and `docs/security.md` for the full hook,
  transport and fail-closed contract.
