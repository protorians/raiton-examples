# 15 — CQRS

**English** | [Français](./README.fr.md)

Commands, queries, exactly-one handlers, TypeBox validation, idempotency, an
explicit state machine, asynchronous receipts and thin HTTP controllers. The
controller never touches the domain: it only goes through `CommandBus` and
`QueryBus`.

- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5725`, global prefix `/api`

## Run

```bash
bun install            # from the repository root
bun run dev:cqrs       # from the repository root
# or
cd examples/15-cqrs && bun run dev
```

The server listens on **http://localhost:5725** with the `/api` prefix. In
development, `GET /api/docs` serves the OpenAPI page.

## Contracts

`source/tickets/ticket.contracts.ts` declares the whole surface with TypeBox:

| Contract | Kind | Name @ version | Payload | Result |
| --- | --- | --- | --- | --- |
| `CreateTicket` | command | `tickets.create@1` | `{title: string(2..120), priority?: "low" \| "normal" \| "high"}` | `Ticket` |
| `AssignTicket` | command | `tickets.assign@1` | `{id: uuid, assignee: string(2..80)}` | `Ticket` |
| `CloseTicket` | command | `tickets.close@1` | `{id: uuid}` | `Ticket` |
| `ReopenTicket` | command | `tickets.reopen@1` | `{id: uuid}` | `Ticket` |
| `GetTicket` | query | `tickets.get@1` | `{id: uuid}` | `Ticket` |
| `ListTickets` | query | `tickets.list@1` | `{status?: "open" \| "assigned" \| "closed"}` | `Ticket[]` |
| `GetTicketStats` | query | `tickets.stats@1` | `{}` | `TicketStats` |

`Ticket` is `{id: uuid, title: string(2..120), priority, status, assignee?:
string(2), createdAt: ISO-8601}`. `TicketStats` is `{total, open, assigned,
closed, highPriority}`, all non-negative integers.

Schemas validate the payload **before** the handler runs. An invalid input
produces `COMMAND_VALIDATION_ERROR` or `QUERY_VALIDATION_ERROR` (`400`) and the
handler is never called.

## Handlers

| Handler | Contract | Role |
| --- | --- | --- |
| `CreateTicketHandler` | `tickets.create` | Creates the ticket (`status: "open"`, priority defaults to `normal`) |
| `AssignTicketHandler` | `tickets.assign` | Assigns the ticket, declared `{idempotent: true}`; rejects a closed ticket |
| `CloseTicketHandler` | `tickets.close` | Closes the ticket, keeps the assignee |
| `ReopenTicketHandler` | `tickets.reopen` | Reopens a closed ticket and drops the assignee |
| `GetTicketHandler` | `tickets.get` | Reads one ticket |
| `ListTicketsHandler` | `tickets.list` | Lists tickets, optional status filter |
| `GetTicketStatsHandler` | `tickets.stats` | Read-only aggregate, never mutates the repository |

`*.command-handler.ts` and `*.query-handler.ts` are discovered by the scanner.
Each contract has **exactly one** handler; a duplicate is refused with
`DUPLICATE_COMMAND_HANDLER` / `DUPLICATE_QUERY_HANDLER`.

## State machine

```text
create → open
open    --assign--> assigned
open    --close---> closed
assigned--close---> closed        (assignee preserved)
closed  --reopen--> open          (assignee dropped)
closed  --assign--> 409 TICKET_NOT_ASSIGNABLE
open    --reopen--> 409 TICKET_NOT_REOPENABLE
assigned--reopen--> 409 TICKET_NOT_REOPENABLE
```

`close` is idempotent for the status value (closing a closed ticket returns it
unchanged) but `reopen` is guarded: only a `closed` ticket can go back to
`open`, otherwise the command fails with `409` instead of silently no-op'ing.
`assign` is likewise guarded so a closed ticket cannot jump back to `assigned`.

## Routes

| Method | Path | Bus | Success |
| --- | --- | --- | --- |
| `POST` | `/api/tickets` | `CommandBus` → `tickets.create` | `201` `{statusCode: 201, data: Ticket}` |
| `GET` | `/api/tickets` | `QueryBus` → `tickets.list` | `200` `{tickets: Ticket[]}` |
| `GET` | `/api/tickets/stats` | `QueryBus` → `tickets.stats` | `200` `TicketStats` |
| `GET` | `/api/tickets/:id` | `QueryBus` → `tickets.get` | `200` `Ticket` |
| `POST` | `/api/tickets/:id/assign` | `CommandBus` → `tickets.assign` | `200` `Ticket` |
| `POST` | `/api/tickets/:id/close` | `CommandBus` → `tickets.close` | `200` `Ticket` |
| `POST` | `/api/tickets/:id/reopen` | `CommandBus` → `tickets.reopen` | `200` `Ticket` |
| `POST` | `/api/ticket-jobs` | `executeCqrsAsync(CommandBus, …)` | `202` `{statusCode: 202, data: receipt}` |
| `GET` | `/api/ticket-jobs/:id` | `getCqrsAsyncResult(id)` | `200` receipt (`queued`/`running`/`completed`/`failed`) |

`GET /api/tickets/stats` is declared before `GET /api/tickets/:id`, so the
static segment wins over the parameter — the stats route is never read as a
ticket id.

## HTTP contract

| Request | Status | Body | Notes |
| --- | ---: | --- | --- |
| `POST /api/tickets` with `{title, priority?}` | `201` | `{statusCode: 201, data: Ticket}` | `priority` defaults to `normal`; `status` starts at `open` |
| `POST /api/tickets` with `{title: "x"}` | `400` | `{errorCode: "COMMAND_VALIDATION_ERROR", message: 'Invalid command payload for "tickets.create"', …}` | Title shorter than 2 characters |
| `POST /api/tickets` with a 121-character title, unknown priority or empty body | `400` | `COMMAND_VALIDATION_ERROR` | Handler never runs, nothing is stored |
| `POST /api/tickets` with the same `idempotencyKey` twice | `409` | `{errorCode: "CQRS_IDEMPOTENCY_CONFLICT", message: "This operation was already processed", …}` | The store marks the key as processed; the original result is **not** replayed |
| `GET /api/tickets` | `200` | `{"tickets":[…]}` | Sorted by `createdAt` ascending |
| `GET /api/tickets?status=assigned` | `200` | `{"tickets":[…]}` | Exact status filter |
| `GET /api/tickets?status=done` | `400` | `{errorCode: "QUERY_VALIDATION_ERROR", message: 'Invalid query payload for "tickets.list"', …}` | Unknown status |
| `GET /api/tickets/stats` | `200` | `{total, open, assigned, closed, highPriority}` | Counts every ticket, whatever its status, for `highPriority` |
| `GET /api/tickets/:id` | `200` | `Ticket` | Unknown UUID → `404` |
| `GET /api/tickets/not-a-uuid` | `400` | `{errorCode: "QUERY_VALIDATION_ERROR", message: 'Invalid query payload for "tickets.get"', …}` | `id` must be a UUID |
| `GET /api/tickets/:unknown-uuid` | `404` | `{errorCode: "TICKET_NOT_FOUND", message: "Ticket introuvable : <id>", …}` | Raised by the handler, translated by the controller |
| `POST /api/tickets/:id/assign` with `{assignee}` | `200` | `Ticket` with `status: "assigned"` | `assignee` must be 2..80 characters |
| `POST /api/tickets/:id/assign` with `{assignee: ""}` | `400` | `{errorCode: "COMMAND_VALIDATION_ERROR", message: 'Invalid command payload for "tickets.assign"', …}` | Validated before the handler |
| `POST /api/tickets/:id/assign` on a closed ticket | `409` | `{errorCode: "TICKET_NOT_ASSIGNABLE", message: "Le ticket <id> est fermé", …}` | The ticket keeps `status: "closed"` and no assignee |
| `POST /api/tickets/:id/close` | `200` | `Ticket` with `status: "closed"` | Assignee is preserved |
| `POST /api/tickets/:id/reopen` on a closed ticket | `200` | `Ticket` with `status: "open"` and no `assignee` key | The assignee is dropped |
| `POST /api/tickets/:id/reopen` on an open/assigned ticket | `409` | `{errorCode: "TICKET_NOT_REOPENABLE", message: "Le ticket <id> n'est pas fermé (<status>)", …}` | Guarded transition |
| Any command on an unknown UUID (`assign`, `close`, `reopen`) | `404` | `{errorCode: "TICKET_NOT_FOUND", message: "Ticket introuvable : <id>", …}` | Same error for the three commands |
| `POST /api/ticket-jobs` with a valid body | `202` | `{statusCode: 202, data: {id, kind: "command", name, version, status, transport: "inline", …}}` | Receipt returned before the handler finishes |
| `POST /api/ticket-jobs` with `{title: "x"}` | `202` | receipt with `status: "failed"` and `errorCode: "COMMAND_VALIDATION_ERROR"` | Inline transport: the failure is already in the receipt |
| `GET /api/ticket-jobs/:id` (known receipt) | `200` | receipt (`completed` with `result`, or `failed` with `error`) | `completedAt` is set once terminal |
| `GET /api/ticket-jobs/:unknown-id` | `404` | `{errorCode: "CQRS_RECEIPT_NOT_FOUND", message: "Reçu introuvable", …}` | Any string is accepted as an id |

Every error uses the framework envelope; CQRS codes are translated by
`translate()` in `tickets.controller.ts`:

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "TICKET_NOT_FOUND",
  "statusCode": 404,
  "message": "Ticket introuvable : 6f1…",
  "errorCode": "TICKET_NOT_FOUND",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/cqrs/",
  "requestId": "…"
}
```

## Try it

```bash
curl -i -X POST http://localhost:5725/api/tickets \
  -H 'content-type: application/json' \
  -d '{"title":"Écran cassé","priority":"high"}'
# HTTP/1.1 201 Created
# {"statusCode":201,"data":{"id":"…","title":"Écran cassé","priority":"high","status":"open","createdAt":"2026-…"}}

ID="…"   # id returned above

curl -X POST http://localhost:5725/api/tickets/$ID/assign \
  -H 'content-type: application/json' \
  -d '{"assignee":"Ada"}'
# {"id":"…","status":"assigned","assignee":"Ada",…}

curl 'http://localhost:5725/api/tickets?status=assigned'
# {"tickets":[{"id":"…","status":"assigned",…}]}

curl http://localhost:5725/api/tickets/stats
# {"total":1,"open":0,"assigned":1,"closed":0,"highPriority":1}

curl -X POST http://localhost:5725/api/tickets/$ID/close
# {"id":"…","status":"closed","assignee":"Ada",…}

curl -X POST http://localhost:5725/api/tickets/$ID/reopen
# {"id":"…","status":"open",…}          # no assignee key

curl -i -X POST http://localhost:5725/api/tickets/$ID/reopen
# HTTP/1.1 409 Conflict
# {"errorCode":"TICKET_NOT_REOPENABLE",…,"message":"Le ticket … n'est pas fermé (open)"}

# Idempotency: the second call with the same key is refused
curl -X POST http://localhost:5725/api/tickets \
  -H 'content-type: application/json' \
  -d '{"title":"Paiement","idempotencyKey":"pay-42"}'
curl -i -X POST http://localhost:5725/api/tickets \
  -H 'content-type: application/json' \
  -d '{"title":"Paiement","idempotencyKey":"pay-42"}'
# HTTP/1.1 409 Conflict
# {"errorCode":"CQRS_IDEMPOTENCY_CONFLICT",…}

# Async execution: immediate receipt, result queryable afterwards
curl -X POST http://localhost:5725/api/ticket-jobs \
  -H 'content-type: application/json' \
  -d '{"title":"Job ticket"}'
# {"statusCode":202,"data":{"id":"…","status":"queued",…}}

curl http://localhost:5725/api/ticket-jobs/<receipt-id>
# {"id":"…","status":"completed","result":{…}}
```

## Pipeline and idempotency

`Application` installs the default CQRS middlewares when `cqrs.enabled` is true:
logging, metrics and handler authorization (`roles` / `scopes`).

`source/tickets/cqrs.setup.ts` adds application-level idempotency:

```ts
CommandBus.current.pipeline.use(
  idempotencyMiddleware(new MemoryIdempotencyStore(), 60_000),
)
```

The key comes from the request body (`idempotencyKey`) and is forwarded to the
bus as metadata. A replay is refused with `CQRS_IDEMPOTENCY_CONFLICT` instead of
re-executing the side effect. `MemoryIdempotencyStore` marks the key as
processed; it does not return the previous result, so the second call receives a
`409`, not the first ticket. In production, replace the memory store with
Redis/SQL.

`configureCqrsExample()` is idempotent: the middleware is installed once per
process.

## Async

`executeCqrsAsync(bus, message)` returns a receipt (`queued`) and runs the
handler on the next microtask. `getCqrsAsyncResult(id)` exposes the final state
(`completed` with `result`, or `failed` with `error`). The HTTP surface is:

- `POST /ticket-jobs` → `202` without waiting for the handler;
- `GET /ticket-jobs/:id` → the receipt, at any stage.

With the `inline` transport, an invalid payload produces a `202` whose receipt is
already `failed` with `errorCode: "COMMAND_VALIDATION_ERROR"` — the validation
error is not turned into a `4xx` because the work was accepted.

## Configuration

```ts
cqrs: {
  enabled: true,
  maxDepth: 8,
  timeoutMs: 5_000,
  idempotency: {enabled: true, ttlMs: 60_000},
  events: {enabled: false, outbox: false},
  async: {enabled: true, transport: "inline"},
}
```

In production, plug a durable idempotency store and a real asynchronous
transport (scheduler or Bull) instead of the inline transport.

## What this example shows

- `source/main.ts` — bootstrap, `configureCqrsExample()` and the OpenAPI plugin
  (non-production only). No handler is mounted by hand: the scanner does it.
- `source/controllers/tickets.controller.ts` — synchronous HTTP surface and the
  `translate()` helper that maps `CqrsError` to `HttpException` (status and
  stable code). `POST /tickets` forwards `idempotencyKey` when present.
- `source/controllers/ticket-jobs.controller.ts` — asynchronous variant:
  `executeCqrsAsync` plus `getCqrsAsyncResult`, `404 CQRS_RECEIPT_NOT_FOUND` for
  an unknown receipt.
- `source/tickets/ticket.contracts.ts` — TypeBox schemas, inferred types and the
  `defineCommand` / `defineQuery` declarations with explicit `version: 1`.
- `source/tickets/commands.command-handler.ts` — four command handlers, the
  `requireTicket` helper and the two guarded transitions
  (`TICKET_NOT_ASSIGNABLE`, `TICKET_NOT_REOPENABLE`).
- `source/tickets/queries.query-handler.ts` — three query handlers; the stats
  handler never mutates the repository.
- `source/tickets/ticket.repository.ts` — singleton `Map` shared by every
  handler. `reopen` rebuilds the ticket without its `assignee`.
- `source/tickets/cqrs.setup.ts` — opt-in idempotency middleware with a memory
  store, installed once.
- `tests/cqrs.test.ts` — 14 integration tests using `createCqrsHarness` and the
  real buses.

## Tests

```bash
bun run test
```

The suite covers the registry, the buses and the HTTP surface:

- **Registry** — command/query handlers registered once, versions `[1]` for
  `tickets.create`, `tickets.reopen` and `tickets.stats`.
- **Bus round-trip** — create, assign, read, filtered list, close.
- **Validation before the handler** — a too-short title rejects and stores
  nothing.
- **Handler-level idempotency** — same key + same payload → conflict, one
  ticket.
- **Async receipt** — `queued`/`running` then `completed` with the result.
- **HTTP happy path** — `201`, assign, filtered list, read, close, `404`, async
  job `202` → `completed`.
- **State machine** — close keeps the assignee, reopen drops it and refuses an
  open ticket with `409`, then assign works again.
- **Closed ticket** — `assign` answers `409 TICKET_NOT_ASSIGNABLE` and the
  ticket stays closed.
- **Stats** — exact aggregate, static route wins over `/:id`, read-only.
- **HTTP idempotency** — replay in `409`, one ticket; a new key creates a
  second one.
- **Schema boundaries** — 1-character and 121-character titles, unknown
  priority, empty body, then exactly 2 and 120 characters accepted.
- **Query/URL validation** — unknown status, non-UUID id, empty assignee, each
  with its exact error code and message.
- **Missing ticket** — `assign`, `close` and `reopen` all answer `404`.
- **Failed job** — invalid payload → `202` receipt `failed`, then `GET` returns
  the failure; unknown receipt → `404 CQRS_RECEIPT_NOT_FOUND`.

The harness starts from a clean registry for every test; no broker and no port
is needed.

## CLI

```bash
bun raiton cqrs list
bun raiton cqrs graph
bun raiton cqrs check
```

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `COMMAND_VALIDATION_ERROR` on create | Title outside `2..120`, unknown priority, or empty body |
| `QUERY_VALIDATION_ERROR` on `/tickets/:id` | The id is not a UUID (e.g. `stats` misspelled) |
| `409 CQRS_IDEMPOTENCY_CONFLICT` | The same `idempotencyKey` was already processed within 60 s |
| `409 TICKET_NOT_ASSIGNABLE` | Assign attempted on a closed ticket: reopen it first |
| `409 TICKET_NOT_REOPENABLE` | Reopen attempted on an open or assigned ticket |
| Async job stuck at `queued` | The inline transport runs on a microtask; in tests, wait for `completed` |

## Next steps

- [`16-ai`](../16-ai) — a gateway driven by CQRS handlers and an AI provider.
- [`14-queues`](../14-queues) — durable background processing instead of the
  inline transport.
