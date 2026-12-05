# 04 — Validation & contracts

**English** | [Français](./README.fr.md)

Schema-first validation with the TypeBox facade from `raiton/contracts`. One
schema drives the TypeScript type, runtime validation, OpenAPI documentation
and the examples consumed by tooling.

- Framework: `raiton` `6.20.1-beta.42`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5714`, global prefix `/api`

## Run

```bash
bun install              # from the repository root
bun run dev:contracts    # from the repository root
# or
cd examples/04-validation-contracts && bun run dev
```

The server listens on **http://localhost:5714** with the `/api` prefix. Open
<http://localhost:5714/api/docs> to browse the generated OpenAPI page.

## Routes

| Method | Path | Input contract | Output contract |
| --- | --- | --- | --- |
| `GET` | `/api/users` | `UserListQuerySchema` (`role`, `q`, `email`) | `User[]` |
| `GET` | `/api/users/:id` | `params.id` UUID | `User` |
| `POST` | `/api/users` | `CreateUserSchema` | `User` (`201`) |
| `PATCH` | `/api/users/:id` | `params.id` + `UpdateUserSchema` | `User` |
| `PUT` | `/api/users/:id` | `params.id` + `ReplaceUserSchema` | `User` |
| `POST` | `/api/users/:id/promote` | `params.id` UUID | `User` |
| `DELETE` | `/api/users/:id` | `params.id` UUID | `204` |
| `GET` | `/api/docs` | — | OpenAPI page (non-production) |
| `GET` | `/api/docs/json` | — | Raw OpenAPI 3.0.0 document |

## Contracts

```ts
UserSchema          {id: uuid, email: email, name: 2..80, role: "admin"|"member", createdAt: string}
CreateUserSchema    {email: email, name: 2..80, age?: integer >= 18}
UpdateUserSchema    {email?: email, name?: 2..80}
ReplaceUserSchema   {email: email, name: 2..80}  // additionalProperties: false
UserListQuerySchema {role?: "admin"|"member", q?: 1..40, email?: email}
UserIdParamsSchema  {id: uuid}
UserListSchema      User[]
```

`Infer<typeof Schema>` derives the TypeScript types; the JSON-Schema options
(`format`, `minLength`, `maximum`, `minimum`) stay serialisable, so the same
objects feed OpenAPI.

## HTTP contract

The store always contains one seeded user: `Ada Lovelace`,
`ada@example.com`, role `admin`.

### Creation

| Request | Status | Body |
| --- | ---: | --- |
| `POST /api/users {"email":"grace@example.com","name":"Grace Hopper","age":30}` | `201` | `{"statusCode":201,"data":{"id":"<uuid>","email":"grace@example.com","name":"Grace Hopper","role":"member","createdAt":"…"}}` |
| same with `"age":18` or `"age":200` | `201` | `18` is the inclusive lower bound; `age` is not stored |
| `{"age":17,…}` | `400` | details `[{path:"age",code:"invalid_number",message:"Expected integer to be greater or equal to 18"}]` |
| `{"age":"30",…}` | `400` | `path:"age"`, `code:"invalid_number"`, `message:"Expected integer"` |
| `{"name":"B",…}` / `{"name":"x".repeat(81),…}` | `400` | `path:"name"`, `code:"invalid_string"` (length 2..80) |
| `{"email":"invalide","name":"A"}` | `400` | one issue per field, paths `email` and `name` |
| `{}` | `400` | two issues per missing field (`Expected required property`, then `Expected string`) |

### Reading and filtering

`q` matches the name **or** the email, case-insensitively; `email` is an exact,
case-insensitive match; `role` is compared verbatim.

| Request | Status | Body |
| --- | ---: | --- |
| `GET /api/users?role=member` | `200` | the created member only |
| `GET /api/users?role=admin` | `200` | the seeded Ada |
| `GET /api/users?q=ada` or `?q=HOPPER` | `200` | one matching user |
| `GET /api/users?q=GRACE%40EXAMPLE` | `200` | `q` also matches the email |
| `GET /api/users?email=ADA%40EXAMPLE.COM` | `200` | one user, exact address |
| `GET /api/users?email=unknown%40example.com` | `200` | `[]`, not a `404` |
| `GET /api/users?role=admin&q=grace` | `200` | `[]` (filters compose) |
| `GET /api/users?q=` | `400` | `path:"query.q"` |
| `GET /api/users?q=<41 chars>` | `400` | `Expected string length less or equal to 40` |
| `GET /api/users?q=<40 chars>` | `200` | accepted, `[]` |
| `GET /api/users?role=root` / `?role=ADMIN` | `400` | `path:"query.role"` (union is case-sensitive) |
| `GET /api/users?email=nope` | `400` | `path:"query.email"`, `code:"invalid_format"` |

### Path parameters

| Request | Status | Body |
| --- | ---: | --- |
| `GET /api/users/<uuid>` | `200` | the user |
| `GET /api/users/pas-un-uuid` | `400` | `details[0].path: "params.id"` |
| `DELETE /api/users/pas-un-uuid` | `400` | `params.id`, the handler never runs |
| `DELETE /api/users/<unknown-uuid>` | `404` | `errorCode: "USER_NOT_FOUND"`, message `Utilisateur introuvable` |
| `DELETE /api/users/<uuid>` | `204` | empty; a second call is `404` |

### Updates

`PATCH` is permissive: every field is optional and unknown keys are dropped
silently. `PUT` is strict: both fields are required and unknown keys are
rejected — that is the observable difference between the two verbs.

| Request | Status | Body |
| --- | ---: | --- |
| `PATCH /api/users/:id {"name":"Ada Byron"}` | `200` | `{…, "name":"Ada Byron"}`; `email`, `role`, `createdAt` preserved |
| `PATCH /api/users/:id {}` or `{"isAdmin":true}` | `200` | unchanged no-op, `isAdmin` never appears |
| `PATCH /api/users/:id {"email":"pas-un-email"}` | `400` | `path:"body.email"` |
| `PATCH /api/users/:id {"name":"A"}` or `{"name":null}` | `400` | `path:"body.name"` |
| `PUT /api/users/:id {"email":"hopper@example.com","name":"Grace M. Hopper"}` | `200` | replaces both fields, keeps `id`, `role`, `createdAt` |
| `PUT /api/users/:id {"email":"hopper@example.com"}` | `400` | issue on `body.name` |
| `PUT /api/users/:id {…,"isAdmin":true}` | `400` | `[{path:"body.isAdmin",code:"invalid_object",message:"Unexpected property"}]` |

### Promotion

| Request | Status | Body |
| --- | ---: | --- |
| `POST /api/users/<member-uuid>/promote` | `200` | `{…,"role":"admin"}` |
| same call again, or on the seeded admin | `409` | `errorCode: "ALREADY_ADMIN"`, message `L'utilisateur est déjà administrateur` |
| `POST /api/users/<unknown-uuid>/promote` | `404` | `USER_NOT_FOUND` |

### Validation envelope

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "VALIDATION_ERROR",
  "message": "Invalid request",
  "statusCode": 400,
  "details": [{"path": "query.email", "code": "invalid_format", "message": "Expected string to match 'email' format"}],
  "docsUrl": "https://github.com/protorians/raiton/blob/main/docs/user-guide/recipes/contracts.md",
  "requestId": "…",
  "hint": "The handler was not executed. Fix the listed fields and retry."
}
```

Paths are prefixed by the validated part: bare (`email`) for `@Input(Schema)`
on the body, `body.*`, `params.*` and `query.*` for
`@Input({params, body, query})`. Errors raised with `HttpException`
(`USER_NOT_FOUND`, `ALREADY_ADMIN`) carry the framework envelope plus
`errorCode`.

## Try it

```bash
curl http://localhost:5714/api/users
# [{"id":"…","email":"ada@example.com","name":"Ada Lovelace","role":"admin","createdAt":"…"}]

curl -X POST http://localhost:5714/api/users \
  -H 'content-type: application/json' \
  -d '{"email":"grace@example.com","name":"Grace Hopper","age":30}'
# {"statusCode":201,"data":{"id":"…","…":"…","role":"member"}}

# Rejected before the handler
curl -i -X POST http://localhost:5714/api/users \
  -H 'content-type: application/json' \
  -d '{"email":"invalide","name":"A"}'
# HTTP/1.1 400 Bad Request
# {"error":true,…,"code":"VALIDATION_ERROR","details":[…]}

curl -i 'http://localhost:5714/api/users?email=nope'
curl -i 'http://localhost:5714/api/users?role=ADMIN'

curl -X PATCH http://localhost:5714/api/users/<uuid> \
  -H 'content-type: application/json' -d '{"name":"Ada Byron"}'

curl -X PUT http://localhost:5714/api/users/<uuid> \
  -H 'content-type: application/json' \
  -d '{"email":"hopper@example.com","name":"Grace M. Hopper","isAdmin":true}'
# {"details":[{"path":"body.isAdmin","code":"invalid_object",…}]}

curl -X POST http://localhost:5714/api/users/<uuid>/promote
curl -i -X POST http://localhost:5714/api/users/<uuid>/promote
# HTTP/1.1 409 Conflict

curl -s http://localhost:5714/api/docs/json | jq '.paths | keys'
# ["/users/", "/users/:id", "/users/:id/promote"]
```

## What this example shows

- `source/main.ts` — bootstrap: `Application` from `raiton.config.ts`
  (port `5714`, prefix `/api`), OpenAPI plugin registered outside production.
- `source/users/user.contract.ts` — all contracts in one place: `UserSchema`,
  `CreateUserSchema`, `UpdateUserSchema`, strict `ReplaceUserSchema`,
  `UserListQuerySchema`, `UserIdParamsSchema`, `UserListSchema`, plus their
  `Infer` types.
- `source/controllers/users.controller.ts` — `@Input` / `@Output` wiring:
  unprefixed for the create body, prefixed (`params`, `body`, `query`) for
  composite parts. Handlers filter the in-memory store; `@Example` publishes a
  runnable example.
- `tests/contracts.test.ts` — 17 integration tests through
  `Application.handle`, plus direct `validateContract` calls and OpenAPI
  document assertions.

## Key concepts

### One schema, three outputs

`CreateUserSchema` is a runtime validator, the source of `CreateUser`
(`Infer`) and the OpenAPI request body. No duplication between validation and
documentation.

### Unprefixed versus prefixed paths

`@Input(CreateUserSchema)` validates the body and reports bare paths (`email`,
`age`). `@Input({params, body})` validates several parts and prefixes every
issue (`params.id`, `body.name`), which is what makes a malformed UUID
distinguishable from an invalid body.

### Permissive PATCH, strict PUT

`UpdateUserSchema` has only optional fields and allows additional properties,
so an empty or unknown-key `PATCH` is a valid no-op. `ReplaceUserSchema` sets
`additionalProperties: false`, so `PUT` rejects typos with
`invalid_object / Unexpected property`.

### Contracts outside HTTP

`validateContract(schema, value)` returns
`{success, value?, issues}`, where each issue carries `path`, `code`,
`message`, and often `expected` / `received`. It is the same engine the
decorators use, without a request or a reply.

### OpenAPI output

`/api/docs/json` returns an OpenAPI **3.0.0** document. Paths keep the router
notation (`/users/` with a trailing slash, `/users/:id` with a colon), input
contracts are inlined in `requestBody`, output contracts become response
schemas, `@Example` is exported as `x-raiton-examples`, and validation errors
appear both in `responses.400` and in `x-raiton-errors`. The documented
success response is `200` even when the runtime status is `201`. `/api/docs`
serves the HTML page pointing at `docs/json`.

## Tests

```bash
bun run test
bun run verify            # runs the declared @Example entries
bun raiton openapi export --out openapi.json
```

The suite is granular on purpose:

- **Creation** — exact `201` payload, UUID and ISO shapes, age bounds
  (`17` / `18` / `200` / `"30"`), name bounds (`1` / `2` / `80` / `81`), missing
  required fields without executing the handler.
- **Reading and query** — role, `q` on name and email, exact `email`
  matching, empty results, `q` bounds (`0` / `40` / `41`), case-sensitive
  role union, malformed `query.email`.
- **Composite params** — `params.id` prefix on `GET` / `DELETE`, merged with
  body issues on `PATCH`.
- **Updates** — partial `PATCH`, empty and unknown-key no-ops, invalid email /
  name / `null`, strict `PUT`, unexpected property, unknown UUID.
- **Promotion and deletion** — one-shot promotion, seeded admin conflict,
  malformed versus unknown UUID.
- **Contracts and OpenAPI** — `validateContract` success/issues with
  `expected` / `received`, document version, paths, query parameters, inlined
  request body, `x-raiton-examples`, `x-raiton-errors`, HTML page.

## Next steps

- [`05-middleware-guards`](../05-middleware-guards) — reject requests before
  validation with middleware and guards.
- [`06-auth-jwt`](../06-auth-jwt) — authenticate callers and combine roles and
  scopes.
