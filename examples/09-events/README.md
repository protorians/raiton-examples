# 09 — Events

**English** | [Français](./README.fr.md)

Event runtime: versioned contract, validation, subscriber, derived event,
idempotency and a read projection exposed over HTTP.

- Framework: `raiton` `6.20.1-beta.42`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5719`, global prefix `/api`

## Run the example

```bash
bun run dev:events
```

Server: **http://localhost:5719**, prefix `/api`.

The default transport is **memory**: no broker is required. Events are delivered
in-process, which is enough for development, tests and a modular monolith.

## Event chain

```text
POST /api/users
  └─ UsersController.create()             (contract validation, email uniqueness)
       └─ UsersService.register()
            ├─ UserProjection.register()  (immediate state)
            └─ EventBus.publish(UserRegistered)
                 └─ UserEventsSubscriber.registered()
                      ├─ appends a timeline entry
                      └─ ctx.publish(WelcomeEmailQueued)
                           └─ UserEventsSubscriber.queued()
                                ├─ sets welcomeEmailQueued
                                └─ appends a timeline entry
```

Both contracts live in `source/events/user-registered.event.ts`:

- `examples.user.registered@1` — payload `{userId, email, name, plan}`;
- `examples.user.welcome-email-queued@1` — derived `{userId, email}`.

The subscriber `source/subscribers/user-events.subscriber.ts` declares
`@EventSubscriber({idempotency: true, dlq: true})` and two `@OnEvent` methods. It
injects the projection through `@Inject(UserProjection)`.

## HTTP contract

| Method | Path | Success | Errors |
| --- | --- | --- | --- |
| `POST` | `/api/users` | `201` `{statusCode, data: user, event: {id, name, version, transport}}` | `400 VALIDATION_ERROR` (contract issues), `409 EMAIL_ALREADY_REGISTERED` |
| `GET` | `/api/users` | `200` `{users: [...]}`, sorted by registration date | — |
| `GET` | `/api/users/:id` | `200` user (`welcomeEmailQueued`, `timeline`) | `404 USER_NOT_FOUND` |
| `GET` | `/api/users/:id/timeline` | `200` `{userId, timeline: [{event, eventId, correlationId, causationId, at}]}` | `404 USER_NOT_FOUND` |
| `POST` | `/api/users/:id/welcome-email` | `202` `{data: {userId, event: {id, name, version, transport}}}` | `404 USER_NOT_FOUND` |
| `GET` | `/api/events/contracts` | `200` `{contracts: [{name, version, key, description, payload, examples}]}` | — |
| `GET` | `/api/events/contracts/:name` | `200` a single contract description | `404 EVENT_CONTRACT_NOT_FOUND` |

### Contract rules

| Field | Rule | Failure |
| --- | --- | --- |
| `userId` | required, `minLength: 1` | `400`, issue path `userId` |
| `email` | required, `format: "email"` | `400`, issue path `email` |
| `name` | required, `2..80` characters, upper bound inclusive | `400`, issue path `name`, message `Expected string length less or equal to 80` |
| `plan` | `"free" \| "pro"` (defaults to `free`) | `400`, issue path `plan`, message `Expected union value` |

Validation is performed by `UserRegistered.validate()`, not by a duplicated DTO.
A rejected body produces `400 VALIDATION_ERROR` with the issues joined in the
message (`Payload invalide (email: …; name: …)`) and creates nothing: neither a
projection row nor an event.

### Edge cases

| Situation | Observed response |
| --- | --- |
| Same email twice, any casing (`Ada@Example.com`) | `409 EMAIL_ALREADY_REGISTERED`; the check runs before `register`, so no event is published and the first user is untouched |
| Replayed event id (`{id: "fixed"}` twice) | The subscriber's idempotency key skips the second delivery: one timeline pair, `handled` length `1` |
| Replay of the welcome email (`POST …/welcome-email` twice) | Same deterministic event id `welcome:<userId>`: `202` both times, only one extra timeline entry |
| Derived event | `correlationId` is preserved from the parent, `causationId` equals the parent `eventId` |
| Envelope with a foreign identity | `parse()` rejects it with `EVENT_ENVELOPE_INVALID`: `Envelope identity x@1 does not match examples.user.registered@1` |
| Subscriber always throws | After `attempts + 1` tries the envelope goes to the DLQ (`attempts: 3` for 2 retries), `handled` stays empty |
| Unknown contract name | `404 EVENT_CONTRACT_NOT_FOUND` (`Contrat inconnu : …`) |
| Unknown user | `404 USER_NOT_FOUND` on read, timeline and replay |

## Contract catalogue

`GET /api/events/contracts` is generated from `defineEvent()`: the stable
`name@version` key, the description, the JSON Schema derived from the payload
schema and the declared examples. No TypeScript import is needed on the client
side.

```json
{
  "name": "examples.user.registered",
  "version": 1,
  "key": "examples.user.registered@1",
  "description": "Un utilisateur vient de s'inscrire sur la plateforme",
  "payload": {
    "type": "object",
    "required": ["userId", "email", "name", "plan"],
    "properties": {
      "userId": {"minLength": 1, "type": "string"},
      "email": {"format": "email", "type": "string"},
      "name": {"minLength": 2, "maxLength": 80, "type": "string"},
      "plan": {"anyOf": [{"const": "free", "type": "string"}, {"const": "pro", "type": "string"}]}
    }
  },
  "examples": [{"name": "default", "payload": {"userId": "user_1", "email": "ada@example.com", "name": "Ada Lovelace", "plan": "free"}}]
}
```

## Try it

```bash
BASE=http://localhost:5719/api

curl -s -X POST $BASE/users \
  -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","name":"Ada Lovelace","plan":"free"}'
# → {"statusCode":201,"data":{...},"event":{"id":"evt_…","name":"examples.user.registered","version":1,"transport":"memory"}}

# Duplicate email (case-insensitive) → 409 EMAIL_ALREADY_REGISTERED
curl -s -X POST $BASE/users \
  -H 'content-type: application/json' \
  -d '{"email":"Ada@Example.com","name":"Ada Again","plan":"pro"}'

# Invalid contract → 400 VALIDATION_ERROR with the issue list
curl -s -X POST $BASE/users \
  -H 'content-type: application/json' \
  -d '{"email":"pas-un-email","name":"A"}'

# Projection after the subscriber ran
curl -s $BASE/users
curl -s $BASE/users/<id>
curl -s $BASE/users/<id>/timeline

# Idempotent replay of the derived event
curl -s -X POST $BASE/users/<id>/welcome-email
curl -s -X POST $BASE/users/<id>/welcome-email

# Contract catalogue
curl -s $BASE/events/contracts
curl -s $BASE/events/contracts/examples.user.registered
```

After a few milliseconds (asynchronous subscriber processing), the detail shows
`welcomeEmailQueued: true` and two timeline entries. The `POST` intentionally
does **not** wait for the handler: that is the at-least-once semantics of the
runtime, not a distributed transaction.

## What this example shows

| File | Role |
| --- | --- |
| `source/events/user-registered.event.ts` | `UserRegistered` (name, version, TypeBox payload, metadata, example) and the derived `WelcomeEmailQueued` |
| `source/subscribers/user-events.subscriber.ts` | `@EventSubscriber` with `queue`, `concurrency`, `retry`, `dlq`, `idempotency`; `@OnEvent` handlers and `ctx.publish` |
| `source/users/users.service.ts` | Publishes on `EventBus` with headers; deterministic id `welcome:<userId>` for the replay |
| `source/users/user.projection.ts` | Read model: `register`, `find`, `findByEmail` (case-insensitive), `all`, `appendTimeline`, `markWelcomeEmailQueued`, `clear` |
| `source/users/user.types.ts` | `RegisterUserBody`, `UserView`, `TimelineEntry` |
| `source/controllers/users.controller.ts` | Contract validation, `409` uniqueness guard, timeline and replay routes |
| `source/controllers/events.controller.ts` | Contract catalogue built from `jsonSchema()` and `examples` |
| `tests/events.test.ts` | 12 tests over the in-memory harness and `Application.handle` |

Key points:

- `defineEvent()`: stable name, version, TypeBox schema, examples and validation
  before publication.
- HTTP body validation with `UserRegistered.validate()`: the event contract stays
  the single source of truth.
- `EventBus` injected into a service: the service ignores the transport.
- `@EventSubscriber()` and `@OnEvent()` discovered by the scanner
  (`*.event.ts`, `*.subscriber.ts`).
- A derived event published with `ctx.publish()`: `correlationId` is preserved
  and `causationId` references the parent event.
- `idempotency: true`: replaying the same event id does not duplicate side
  effects.
- `dlq: true`: after the retries are exhausted, the envelope is kept with the
  last error for investigation.

## Configuration

`raiton.config.ts` enables the runtime and sets the reliability policy:

```ts
events: {
  enabled: true,
  defaultTransport: "memory",
  retry: {attempts: 3, backoff: "exponential", baseDelayMs: 200, maxDelayMs: 2_000, jitter: true},
  dlq: {enabled: true},
  idempotency: {enabled: true, ttlMs: 86_400_000},
}
```

Useful environment variables: `RAITON_EVENTS_ENABLED`,
`RAITON_EVENTS_TRANSPORT`, `RAITON_EVENTS_DLQ`, `RAITON_REDIS_URL`,
`RAITON_AMQP_URL`. The memory transport is **not durable**: in production use
Redis Streams or RabbitMQ (see the framework
`docs/user-guide/events/transports.md`).

## CLI

```bash
bun raiton events list
bun raiton events inspect examples.user.registered
bun raiton events graph
bun raiton events publish examples.user.registered \
  --payload '{"userId":"u1","email":"a@b.com","name":"Ada Lovelace","plan":"free"}' \
  --dry-run
bun raiton events dlq list
```

## Tests

```bash
bun run test
```

The tests use `createEventHarness` (`raiton/events`) and contact no broker:

| Test | What it pins |
| --- | --- |
| Contract validation | a valid payload passes; `email` and `name` issues are reported |
| Chain and causality | two timeline entries in order, `correlationId` preserved, `causationId` = parent `eventId`, empty DLQ |
| Idempotency | the same event id twice: one `handled` delivery, no duplicate side effect |
| HTTP publication | `201`, event envelope, projection updated after `drain()` |
| Timeline and replay | `202` with `welcome:<id>`, timeline grows once, `404` for unknown users |
| Invalid body | `400 VALIDATION_ERROR` and an empty projection |
| Duplicate email | `409 EMAIL_ALREADY_REGISTERED`, case-insensitive, no second event received |
| Contract catalogue | exact two-contract payload, schema, examples, `key` |
| Unknown contract | `404 EVENT_CONTRACT_NOT_FOUND` |
| Contract boundaries | `name` 80 accepted / 81 refused, `plan` union, missing `userId` issues |
| `create` / `parse` | `evt_` id, reserved headers, foreign identity rejected |
| DLQ | `attempts: 3`, original envelope and correlation kept, error message, `handled` empty |

## Next steps

- [`10-scheduler`](../10-scheduler): cron, interval and named tasks.
- [`11-plugins`](../11-plugins): plugin scopes, hooks and middleware.
- [`08-websockets`](../08-websockets): per-connection state and real-time frames.
