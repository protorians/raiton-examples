# 03 — Dependency injection

**English** | [Français](./README.fr.md)

A thin controller, a business service, an in-memory repository and a
cross-cutting audit service: a complete injection chain with singletons,
transient instances and lifecycle hooks.

- Framework: `raiton` `6.20.1-beta.42`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5713`, global prefix `/api`

## Run

```bash
bun install            # from the repository root
bun run dev:di         # from the repository root
# or
cd examples/03-dependency-injection && bun run dev
```

The server listens on **http://localhost:5713** with the `/api` prefix.

## Routes

| Method | Path | Handler | Description |
| --- | --- | --- | --- |
| `GET` | `/api/tasks` | `TasksController.list` | List, optional `done` and `q` filters |
| `GET` | `/api/tasks/stats` | `stats` | Totals and completion rate |
| `GET` | `/api/tasks/:id` | `getOne` | One task or `404 TASK_NOT_FOUND` |
| `POST` | `/api/tasks` | `create` | Append a task, `201` |
| `POST` | `/api/tasks/:id/complete` | `complete` | One-way transition, `409` when already done |
| `PATCH` | `/api/tasks/:id` | `update` | Partial update of `title` / `done` |
| `DELETE` | `/api/tasks/:id` | `remove` | `204`, no body |
| `GET` | `/api/audit` | `AuditController.list` | Latest audit entries, `limit` 1..100 |
| `GET` | `/api/diagnostics/lifetimes` | `DiagnosticsController.lifetimes` | Singleton vs transient identities |

## HTTP contract

### Tasks

A task is `{"id":"<uuid-v4>","title":"…","done":false,"createdAt":"<ISO-8601>"}`.
The store starts empty; because the repository is a process-wide singleton, the
tests clear it (and the audit trail) before each scenario.

| Request | Status | Body |
| --- | ---: | --- |
| `POST /api/tasks {"title":"Écrire un exemple"}` | `201` | `{"statusCode":201,"data":{"id":"…","title":"Écrire un exemple","done":false,"createdAt":"…"}}` |
| `POST /api/tasks {"title":"  Écrire  "}` | `201` | the stored title is `Écrire` (trimmed) |
| `POST /api/tasks {"title":"   "}` | `400` | `errorCode: "TITLE_REQUIRED"`, message `Le titre est obligatoire` |
| `POST /api/tasks {}` or `{"title":42}` | `400` | `TITLE_REQUIRED`; the handler never runs |
| `GET /api/tasks` | `200` | array ordered by `createdAt` (creation order) |
| `GET /api/tasks?done=true` | `200` | only completed tasks |
| `GET /api/tasks?done=false` | `200` | only pending tasks |
| `GET /api/tasks?done=maybe` / `done=TRUE` / `done=` | `400` | `INVALID_DONE_FILTER`, message `done doit valoir true ou false` |
| `GET /api/tasks?q=%20RELIRE%20` | `200` | `q` is trimmed, case-insensitive, substring of `title` |
| `GET /api/tasks?q=zzz` | `200` | `[]` |
| `GET /api/tasks?done=false&q=relire` | `200` | filters compose |
| `GET /api/tasks/stats` | `200` | `{"total":3,"done":1,"pending":2,"completionRate":33}` |
| `GET /api/tasks/stats` (empty store) | `200` | `{"total":0,"done":0,"pending":0,"completionRate":0}` |
| `GET /api/tasks/inconnue` | `404` | `TASK_NOT_FOUND`, message `Tâche introuvable : inconnue` |
| `PATCH /api/tasks/:id {"done":true}` | `200` | merged task, `done` flipped |
| `PATCH /api/tasks/:id {"title":"  Relire deux fois  "}` | `200` | title trimmed, other fields preserved |
| `PATCH /api/tasks/:id {}` or `{"unknown":"x"}` | `400` | `EMPTY_UPDATE`, message `Aucun champ à mettre à jour` |
| `PATCH /api/tasks/:id {"done":"true"}` | `400` | `INVALID_DONE_VALUE`, message `done doit être un booléen` |
| `PATCH /api/tasks/:id {"title":"   ","done":true}` | `400` | `TITLE_REQUIRED`; nothing is written |
| `PATCH /api/tasks/inconnue {"done":true}` | `404` | `TASK_NOT_FOUND` |
| `POST /api/tasks/:id/complete` | `200` | `{…,"done":true}` |
| `POST /api/tasks/:id/complete` (again) | `409` | `TASK_ALREADY_DONE`, message `Tâche déjà terminée : <id>` |
| `POST /api/tasks/inconnue/complete` | `404` | `TASK_NOT_FOUND` |
| `DELETE /api/tasks/:id` | `204` | empty body; a second call is `404` |

`completionRate` is `Math.round(done / total * 100)`; 1 done out of 3 is `33`,
2 out of 3 is `67`.

### Audit

Every mutation (`create`, `update`, `complete`, `remove`) appends
`{"action":"<verb>:<id>","at":"<ISO-8601>"}`. `GET /api/audit` returns the
newest first, capped to the 20 most recent entries, while `total` counts every
entry ever recorded.

| Request | Status | Body |
| --- | ---: | --- |
| `GET /api/audit` | `200` | `{"entries":[…20 max…],"total":n}` |
| `GET /api/audit?limit=2` | `200` | exactly 2 entries, same `total` |
| `GET /api/audit?limit=100` | `200` | accepted, still at most 20 entries |
| `GET /api/audit?limit=2.5` | `200` | `parseInt` keeps `2` |
| `GET /api/audit?limit=0` / `101` / `-1` / `abc` | `400` | `INVALID_AUDIT_LIMIT`, message `limit doit être un entier entre 1 et 100` |

Failed validations never reach the service, so they emit no audit entry.

### Lifetimes

`GET /api/diagnostics/lifetimes`:

```json
{
  "singleton": {
    "sameInstance": true,
    "mounted": true,
    "initializedAt": "2026-…Z",
    "lifecycle": ["onInit", "onMount"]
  },
  "transient": {"sameInstance": false, "first": "…", "second": "…"}
}
```

## Try it

```bash
curl -X POST http://localhost:5713/api/tasks \
  -H 'content-type: application/json' \
  -d '{"title":"Écrire un exemple"}'
# {"statusCode":201,"data":{"id":"…","title":"Écrire un exemple","done":false,"createdAt":"…"}}

curl http://localhost:5713/api/tasks
# [{"id":"…","title":"Écrire un exemple","done":false,"createdAt":"…"}]

curl 'http://localhost:5713/api/tasks?done=false&q=%C3%A9crire'
# [ …]

curl http://localhost:5713/api/tasks/stats
# {"total":1,"done":0,"pending":1,"completionRate":0}

ID=$(curl -s -X POST http://localhost:5713/api/tasks \
  -H 'content-type: application/json' -d '{"title":"Relire"}' | jq -r '.data.id')

curl -X POST "http://localhost:5713/api/tasks/$ID/complete"
# {…,"done":true}

curl -i -X POST "http://localhost:5713/api/tasks/$ID/complete"
# HTTP/1.1 409 Conflict

curl http://localhost:5713/api/audit?limit=2
# {"entries":[{"action":"completed:…","at":"…"},{"action":"created:…","at":"…"}],"total":2}

curl http://localhost:5713/api/diagnostics/lifetimes
# {"singleton":{…},"transient":{…}}
```

## What this example shows

- `source/main.ts` — bootstrap: `Application` from `raiton.config.ts`
  (port `5713`, prefix `/api`) plus the OpenAPI plugin outside production.
- `source/tasks/tasks.repository.ts` — `@Injectable(LifetimeEnum.SINGLETON)`
  repository backed by a `Map`. Implements `onInit`, `onMount` and `onUnmount`,
  and records the hook order in `lifecycle` for the tests.
- `source/tasks/tasks.service.ts` — `@Injectable(SINGLETON)` service receiving
  `@Inject(TasksRepository)` and `@Inject(AuditService)`. It owns the business
  rules and throws domain errors (`TaskNotFoundError`,
  `TaskAlreadyDoneError`) that know nothing about HTTP.
- `source/tasks/audit.service.ts` — `SINGLETON` cross-cutting service, newest
  first, capped at 20 recent entries.
- `source/tasks/request-stamp.service.ts` — `TRANSIENT` service used to prove
  that a new instance is resolved on every injection.
- `source/controllers/tasks.controller.ts` — depends on `TasksService` through
  `@Inject`, parses query strings, validates bodies (`readTitle`, `done`,
  `EMPTY_UPDATE`) and translates domain errors into `HttpException` with stable
  codes (`translate`).
- `source/controllers/audit.controller.ts` — validates `limit` at the edge
  instead of silently clamping it.
- `source/controllers/diagnostics.controller.ts` — read-only endpoint resolving
  the container twice by class token.
- `tests/di.test.ts` — 16 integration tests; the repository and the audit trail
  are cleared before each test.

## Key concepts

### Constructor injection

`@Inject(Token)` on a constructor parameter tells the container which token to
resolve. The controller, the service and both services' dependencies are wired
without a manual factory.

### Lifetimes

- `SINGLETON`: one instance per container, so data and lifecycle flags survive
  across requests.
- `TRANSIENT` (the default of `@Injectable()` without an argument): a fresh
  instance for every resolution, even twice inside one request.

`Application.container.get<T>("Name")` and `Application.container.resolve(T)`
return the same singleton instance; the tests assert that identity.

### Lifecycle hooks

The container calls `onInit()` then `onMount()`; `onUnmount()` runs when the
scope is torn down. They are plain methods — no interface to implement.

### Domain errors versus HTTP

Services throw `TaskNotFoundError` / `TaskAlreadyDoneError`. The controller maps
them to `404 TASK_NOT_FOUND` / `409 TASK_ALREADY_DONE`, so the service stays
reusable outside HTTP and the API contract stays stable.

### Validation at the edge

`@Query` and `@Body` return raw values. Missing, blank or wrongly typed inputs
are rejected before the service (and the audit trail) is touched:
`TITLE_REQUIRED`, `INVALID_DONE_FILTER`, `INVALID_DONE_VALUE`, `EMPTY_UPDATE`.

## Tests

```bash
bun run test
```

The suite is granular on purpose:

- **Container** — singleton identity through both APIs, lifecycle order,
  transient uniqueness (including two resolutions in one request), diagnostics
  payload.
- **Creation and reads** — exact `201` payload and key set, ISO timestamp,
  trimming, `TITLE_REQUIRED` variants with no write and no audit entry, list
  ordering, exact item, `TASK_NOT_FOUND`.
- **Filters and stats** — `done=true/false`, case-insensitive trimmed `q`,
  combined filters, `INVALID_DONE_FILTER` on `maybe` / `TRUE` / empty, empty
  stats, 33 % and 67 % rounding.
- **Updates** — merged `PATCH`, whitespace trimming, `EMPTY_UPDATE`,
  `INVALID_DONE_VALUE`, blank title, no partial write.
- **Completion and deletion** — one-shot completion with `409` and its message,
  `204` then `404`, stats after deletion.
- **Audit** — newest-first ordering across five mutations, 20-entry cap over
  25 actions, `limit` bounds (`0`, `101`, `-1`, `abc`, `2.5`).

## Useful commands

```bash
bun raiton routes         # list the compiled routes
bun raiton inspect --json # inspect artifacts and injection metadata
bun raiton doctor         # check the project configuration
```

## Next steps

- [`04-validation-contracts`](../04-validation-contracts) — declare the same
  rules as runtime contracts instead of hand-written checks.
- [`05-middleware-guards`](../05-middleware-guards) — move cross-cutting
  concerns into middleware and guards.
