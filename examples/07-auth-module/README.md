# 07 — Auth module

**English** | [Français](./README.fr.md)

Integration of the **`@raiton/auth`** module: identity, durable sessions,
multi-tenant organisations and RBAC, mounted through the Raiton package bridge.

> The module is consumed from **npmjs** (`@raiton/auth@^0.1.0`), like every
> `@raiton/*` module. No local path (`file:`, `link:`, `workspace:`) is used.
> See [`AGENTS.md`](../../../AGENTS.md).

- Framework: `raiton` `6.20.1-beta.42`
- Module: `@raiton/auth` `^0.1.0`, in-memory adapter
- Runtime: **Bun** (`>= 1.4`)
- Port: `5717`, global prefix `/api`

## Prepare the environment

```bash
cp .env.example .env
bun install
bun run dev:auth-module
```

Server: **http://localhost:5717**, prefix `/api`.

`AUTH_ACCESS_TOKEN_SECRET` (32 characters minimum) signs the module access
tokens. Without it, `AuthPlugin` refuses to boot.

## What is mounted

`source/main.ts` mounts no module controller by hand. The `package.json` of
`@raiton/auth` declares:

```json
"raiton": {
  "artifacts": "./source/artifacts.ts"
}
```

The Raiton bridge discovers that artifact and mounts:

- `AuthPlugin` (idempotent): kernel, `local`/`jwt`/`api-key` verifiers, events
  and health check;
- the module REST controllers: `auth`, `organizations`, `access-control`,
  preferences, federation and privacy;
- the maintenance scheduler and the queue processors.

Active capabilities are declared in `raiton-auth.config.json`:

```json
{
  "mode": "multi",
  "capabilities": ["identity", "organizations", "access-control"]
}
```

`foundation` is always included. The capabilities that are not enabled
(`preferences`, `federation`, `privacy`) stay documented but their routes refuse
the call until they are added to the configuration.

## HTTP contract

### Module routes

| Method | Path | Success | Errors |
| --- | --- | --- | --- |
| `GET` | `/api/auth/health` | `200` `{status: "healthy", adapter: "memory", capabilities, checks}` | — |
| `POST` | `/api/auth/sign-up` | `200` user + root organisation | `400 VALIDATION_ERROR` (password < 8), `409 AUTH_IDENTIFIER_CONFLICT` |
| `POST` | `/api/auth/sign-in` | `200` `{accessToken, refreshToken, sessionId, user, organizations}` | `401 AUTH_INVALID_CREDENTIALS` (unknown account **and** wrong password) |
| `POST` | `/api/auth/refresh` | `200` rotated `{accessToken, refreshToken, sessionId}` | `401 AUTH_REFRESH_REUSED` (replay), `401 AUTH_REFRESH_INVALID` (unknown/revoked) |
| `GET` | `/api/auth/me` | `200` current profile | `401 UNAUTHENTICATED` + `www-authenticate: Bearer` |
| `GET` | `/api/auth/sessions` | `200` array, the current session has `current: true` | `401 UNAUTHENTICATED` |
| `POST` | `/api/auth/logout` | `200` `{success: true}` | `401 UNAUTHENTICATED` (session already revoked) |
| `GET` | `/api/organizations/current` | `200` organisation view (`id`, `isFounder`, …) | `403 AUTH_TENANT_FORBIDDEN` |
| `GET` | `/api/organizations/current/members` | `200` paginated members | `403 AUTH_TENANT_FORBIDDEN` / `AUTH_PERMISSION_DENIED` |
| `POST` | `/api/organizations/current/members` | `200` membership (`isFounder: false` for an invitee) | module `AuthError` |
| `GET` | `/api/organizations/current/invitations` | `200` pending invitations | `403` |
| `GET` | `/api/access-control/roles` | `200` seeded roles per organisation (`Admin`, `Manager`, `Editor`, …) | `403` |
| `GET` | `/api/access-control/me/permissions` | `200` effective permissions | `403` |

### Application routes

`source/controllers/workspace.controller.ts` composes the module guards on the
application's own business routes.

| Method | Path | Guards | Success | Errors |
| --- | --- | --- | --- | --- |
| `GET` | `/api/workspace/context` | `@Authenticate("jwt")` + `@Tenant()` | `200` `{principal, tenant, scope, permissions}` | `403 AUTH_TENANT_FORBIDDEN` |
| `GET` | `/api/workspace/members` | `@Tenant()` + `@Can("member", "read")` | `200` `{organizationId, allowed: true, note}` | `403 AUTH_PERMISSION_DENIED` |
| `GET` | `/api/workspace/members/:memberId` | `@Tenant()` + `@Can("member", "read")` | `200` member (`status`, `role`, `isFounder`, `joinedAt`) | `404 MEMBER_NOT_FOUND` |
| `DELETE` | `/api/workspace/members/:memberId` | `@Tenant()` + `@Can("member", "delete")` | `200` `{removed: true, memberId}` | `404 MEMBER_NOT_FOUND`, `403 AUTH_MEMBERSHIP_REQUIRED` |
| `POST` | `/api/workspace/invitations` | `@Tenant()` + `@Can("invitation", "create")` | `201` `{data: {invitationId, expiresAt}}`, idempotent per target | `400 VALIDATION_ERROR` (blank target) |
| `GET` | `/api/workspace/permissions/:domain/:action` | `@Tenant()` | `200` `{permission, allowed}` (never throws) | `403 AUTH_TENANT_FORBIDDEN` |
| `GET` | `/api/workspace/settings` | `@Tenant()` + `@Can("setting", "update")` | `200` `{userId, allowed: true, note}` | `403 AUTH_PERMISSION_DENIED` |

### Edge cases worth knowing

| Situation | Observed response |
| --- | --- |
| Wrong password vs unknown account | Same `401 AUTH_INVALID_CREDENTIALS` and same message: no account enumeration |
| Weak password at sign-up | `400 VALIDATION_ERROR`, `details: [{path: "password", code: "invalid_string", …}]`, no account created |
| Duplicate sign-up | `409 AUTH_IDENTIFIER_CONFLICT`, the first account is untouched |
| Refresh replay | First rotation succeeds; replaying the consumed token → `401 AUTH_REFRESH_REUSED`; the rotated token becomes `AUTH_REFRESH_INVALID` (family revocation) |
| Logout then reuse | `200 {success: true}`, then `401 UNAUTHENTICATED` on `/me` (fail closed) and on a second logout |
| `Editor` role on `setting:update` | `403 AUTH_PERMISSION_DENIED`, `details: {permission: "setting:update"}` |
| Removed member, route with `@Can` | `403 AUTH_PERMISSION_DENIED`, `details: {permission: "member:read"}` (the guard runs before the membership check) |
| Removed member, route without `@Can` | `403 AUTH_TENANT_FORBIDDEN` |
| Delete twice / unknown member | `404 MEMBER_NOT_FOUND` (`errorCode`), because `listMembers` keeps `status: "removed"` rows and the handler only accepts active memberships |
| Delete the founder | `403 AUTH_MEMBERSHIP_REQUIRED` (module invariant, re-thrown as `HttpException`) |
| Unknown route / wrong method | `404 NOT_FOUND` / `405 METHOD_NOT_ALLOWED` with `allowed: ["POST"]` for `GET /api/auth/sign-in` |

Module failures keep the module `code` and status. The application wraps them in
the example envelope, so a client can switch on `code` (module) or `errorCode`
(`HttpException`) with the same value:

```json
{
  "message": "Permission refusée.",
  "statusCode": 403,
  "errorCode": "AUTH_PERMISSION_DENIED",
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "AUTH_PERMISSION_DENIED",
  "docsUrl": "https://github.com/protorians/raiton/blob/main/docs/user-guide/security.md",
  "hint": "Run `raiton explain <requestId>` to inspect the failing step.",
  "requestId": "mxav79oy-a-sah5e41b",
  "details": {"permission": "member:read"}
}
```

## Demonstration flows

```bash
EMAIL="ada-$(date +%s)@example.com"
BASE=http://localhost:5717/api

# 1. Sign-up (creates the root organisation in multi mode)
curl -s -X POST $BASE/auth/sign-up \
  -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"Password1\"}"

# 2. Sign-in: read accessToken / refreshToken / organizations[0].id
curl -s -X POST $BASE/auth/sign-in \
  -H 'content-type: application/json' \
  -d "{\"identifier\":\"$EMAIL\",\"password\":\"Password1\"}"

TOKEN="…"          # accessToken returned by sign-in
REFRESH="…"        # refreshToken returned by sign-in
ORG="…"            # organizations[0].id

# 3. Profile and durable sessions
curl -s -H "authorization: Bearer $TOKEN" $BASE/auth/me
curl -s -H "authorization: Bearer $TOKEN" $BASE/auth/sessions

# 4. Organisation and RBAC permissions
curl -s -H "authorization: Bearer $TOKEN" $BASE/organizations/current
curl -s -H "authorization: Bearer $TOKEN" $BASE/access-control/me/permissions

# 5. Application controller reusing the module guards
curl -s -H "authorization: Bearer $TOKEN" $BASE/workspace/context
curl -s -H "authorization: Bearer $TOKEN" $BASE/workspace/members

# 6. Introspect a permission without raising an error
curl -s -H "authorization: Bearer $TOKEN" $BASE/workspace/permissions/setting/update
# → {"permission":"setting:update","allowed":true}

# 7. Rotate, then replay the consumed token
curl -s -X POST $BASE/auth/refresh \
  -H 'content-type: application/json' -d "{\"refreshToken\":\"$REFRESH\"}"
# → 200 with a new refreshToken
curl -s -X POST $BASE/auth/refresh \
  -H 'content-type: application/json' -d "{\"refreshToken\":\"$REFRESH\"}"
# → 401 {"code":"AUTH_REFRESH_REUSED", …}

# 8. Invite (twice) and list pending invitations
curl -s -X POST $BASE/workspace/invitations \
  -H "authorization: Bearer $TOKEN" -H "x-organization-id: $ORG" \
  -H 'content-type: application/json' -d '{"target":"invite@example.com"}'
curl -s -H "authorization: Bearer $TOKEN" -H "x-organization-id: $ORG" \
  $BASE/organizations/current/invitations
```

An unknown `x-organization-id` (or one the caller is not a member of) returns
`403 AUTH_TENANT_FORBIDDEN`. The tenant is always re-verified server-side.

## Application controller

`source/controllers/workspace.controller.ts` shows the expected composition: the
application keeps its business routes and reuses the module building blocks.

```ts
@Controllable("/workspace")
@Authenticate("jwt")
export class WorkspaceController {
  @Get("/context")
  @Tenant()
  context(@AuthContext() auth: BusinessAuthContext | null, @TenantContext() tenant: any) { … }

  @Get("/members")
  @Tenant()
  @Can("member", "read")
  members(@AuthContext() auth: BusinessAuthContext | null) { … }

  @Delete("/members/:memberId")
  @Tenant()
  @Can("member", "delete")
  async removeMember(@AuthContext() auth: BusinessAuthContext | null, @Param("memberId") memberId: string) { … }
}
```

- `@Tenant()` verifies the membership and attaches `context.state.authContext`;
- `@Can(domain, action)` applies an RBAC permission and answers `403` otherwise;
- `@AuthContext()` and `@TenantContext()` inject the verified views;
- `isAuthError(error)` lets the application re-throw a module `AuthError` as an
  `HttpException`, so founder / last-administrator invariants keep both the
  module `code` and the application envelope.

## What this example shows

| File | Role |
| --- | --- |
| `source/main.ts` | Bootstraps the `Application`; mounts no module controller by hand, only the OpenAPI plugin outside production |
| `source/controllers/workspace.controller.ts` | Application controller: `/context`, `/members`, `/members/:memberId` (read + delete), `/invitations`, `/permissions/:domain/:action`, `/settings`; `readText` trims invitation targets |
| `raiton-auth.config.json` | `mode: "multi"` and the active capabilities consumed by the plugin |
| `raiton.config.ts` | Port `5717`, prefix `/api`, `auth.strategies.jwt.verify: "auth.jwt.verify"`, `validation.responses: "auto"` |
| `main.console.ts` | `defineCli({packages: ["@raiton/auth"]})`: exposes `bun raiton auth …` |
| `tests/auth-module.test.ts` | 18 integration tests over `Application.handle` with a `MockReply` |
| `.env.example` | `AUTH_ACCESS_TOKEN_SECRET`, `PORT` |

## CLI of the module

`main.console.ts` declares the package for the Raiton harvester:

```ts
export default defineCli({
  packages: ["@raiton/auth"],
})
```

```bash
bun raiton auth capabilities list
bun raiton auth capabilities select --apply
bun raiton auth doctor
bun raiton auth org list
```

With the in-memory adapter, `auth doctor` reports `degraded`: the runtime checks
pass, but no persistence manifest exists and the queues stay disabled
(`fallback: "sync"`). That is expected for an example.

## Persistence adapter

The example uses `MemoryAuthAdapter`: no database is required, but data is lost
on restart. In production, generate an ORM adapter:

```bash
bun raiton auth init --orm drizzle --dialect postgres --with-persistence
bun raiton auth generate adapter
```

then expose the adapter through `auth.adapter`, `setAuthAdapter()` or the ORM
provider detected by the plugin.

## Tests

```bash
bun run test:auth-module
```

The tests create an in-memory kernel, register the module verifiers in
`AuthManager`, compile `AuthController`, `OrganizationController`,
`AccessControlController` and the `workspace` controller, then assert:

| Test | What it pins |
| --- | --- |
| Public health check | `status`, `adapter`, exact `capabilities` and `checks` |
| Missing token | `401 UNAUTHENTICATED` + `www-authenticate: Bearer` |
| Sign-up / sign-in / profile | `email`, one durable session with `current: true` |
| Current organisation and tenant context | `id`, `isFounder`, principal roles, permissions |
| RBAC of the founder | `member:read` and `setting:update` both allowed |
| Foreign tenant | `403 AUTH_TENANT_FORBIDDEN` |
| Invalid access token | `401 UNAUTHENTICATED` |
| Single member | member payload, `404 MEMBER_NOT_FOUND` |
| Idempotent invitation | same `invitationId`, one pending invitation, `400 VALIDATION_ERROR` |
| Permission introspection | `{permission, allowed: true|false}` without error |
| Credential errors | identical `401 AUTH_INVALID_CREDENTIALS` for wrong password and unknown account |
| Sign-up contract | `400` with exact `details`, no account created |
| Duplicate identifier | `409 AUTH_IDENTIFIER_CONFLICT`, original account still usable |
| Refresh rotation | new tokens, `AUTH_REFRESH_REUSED`, then `AUTH_REFRESH_INVALID`, `/me` `401` |
| Logout | `200 {success: true}`, then `401` on `/me` and on a second logout |
| Missing permission | `403` with `details.permission`, introspection `false`, tenant role `Editor` |
| Member removal | `200 {removed, memberId}`, `403 AUTH_PERMISSION_DENIED` / `AUTH_TENANT_FORBIDDEN` after removal, `404` on second delete, founder `403 AUTH_MEMBERSHIP_REQUIRED` |
| Framework envelopes | `404 NOT_FOUND`, `405 METHOD_NOT_ALLOWED` with `allowed` |

## Production build

`bun raiton build` relies on **esbuild**, which does not apply
`experimentalDecorators` to TypeScript files resolved from `node_modules`. If the
npm package ships TypeScript, the build fails with
`Parameter decorators only work when experimental decorators are enabled`.

Use `dev` and `test` (Bun transpiles the module TypeScript at runtime) until the
npm package exposes compiled JavaScript (or Raiton forwards `tsconfigRaw` to
esbuild). That is the only known blocker for `raiton build`.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `AuthPlugin` does not start | `AUTH_ACCESS_TOKEN_SECRET` missing or shorter than 32 chars | `cp .env.example .env`, set the secret |
| `403 AUTH_TENANT_FORBIDDEN` | `x-organization-id` unknown or membership missing | use `organizations[0].id` from sign-in |
| `403 AUTH_PERMISSION_DENIED` | Role lacks the permission | inspect `/api/access-control/me/permissions` |
| `401 UNAUTHENTICATED` after a refresh | The old access token belonged to the revoked session | use the `accessToken` returned by `/refresh` |
| `raiton build` fails on decorators | esbuild + TypeScript in `node_modules` | use `dev`/`test` (see above) |

## Next steps

- [`08-websockets`](../08-websockets): real-time channels with socket handlers.
- [`09-events`](../09-events): versioned event contracts and subscribers.
- [`10-scheduler`](../10-scheduler): cron, interval and named tasks.
