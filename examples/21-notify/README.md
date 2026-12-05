# 21 — Notifications

**English** | [Français](./README.fr.md)

Multi-channel notifications with **`@raiton/notify`**: versioned templates,
variable rendering, email/in-app delivery, delivery status, preferences and an
in-app inbox with read receipts.

- Framework: `raiton` `6.20.1-beta.42`
- Bolt: `@raiton/notify` `0.1.0-beta.1`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5745`, global prefix `/api`

## Run

```bash
bun install            # from the repository root
bun run dev:notify     # from the repository root
# or
cd examples/21-notify && bun run dev
```

The server listens on **http://localhost:5745** with the `/api` prefix. The
`inbound` capability is intentionally disabled: it would require an HMAC
secret. The example focuses on templates, outbound delivery, preferences and the
inbox.

## Routes

| Method | Path | Handler | Description |
| --- | --- | --- | --- |
| `POST` | `/api/notify/welcome` | `NotifyController.welcome` | Render and send the `welcome` template |
| `POST` | `/api/notify/preview` | `preview` | Render without sending; report missing variables |
| `GET` | `/api/notify/templates` | `templates` | List versioned templates and their versions |
| `POST` | `/api/notify/preferences` | `preference` | Record a channel preference (upsert) |
| `GET` | `/api/notify/inbox` | `inbox` | In-app inbox for one user (`?userId=`) |
| `POST` | `/api/notify/inbox/:id/read` | `markRead` | Mark one notification as read |
| `GET` | `/api/notify/health` | `health` | Kernel health, counts and checks |

Every route seeds the `welcome` template on first use (`ensureTemplate`), except
`GET /health`, which only observes the kernel.

## HTTP contract

### `POST /api/notify/welcome`

Body (all fields optional):

| Field | Default | Notes |
| --- | --- | --- |
| `name` | `"Ada"` | Trimmed; `""`/whitespace falls back to `"Ada"` |
| `email` | `"ada@example.com"` | Trimmed |
| `userId` | `"user-1"` | Trimmed, used for preferences and the inbox |
| `channels` | `["email", "in-app"]` | Allowed: `email`, `sms`, `push`, `in-app` |

Success (`200`), exact payload:

```json
{
  "status": "sent",
  "template": "welcome",
  "rendered": "Bonjour Ada, votre compte est prêt. À bientôt !",
  "reason": null,
  "deliveries": [
    {"channel": "email", "status": "sent", "reason": null},
    {"channel": "in-app", "status": "delivered", "reason": null}
  ]
}
```

| Scenario | Status | `status` | `deliveries` |
| --- | ---: | --- | --- |
| default channels | `200` | `sent` | email `sent`, in-app `delivered` |
| `channels: ["email"]` only | `200` | `sent` | email only |
| channel disabled by preference | `200` | `sent` | that channel `skipped`, `reason: "preference-disabled"` |
| every requested channel disabled | `200` | `undeliverable` | all `skipped`, `reason: "no-authorized-channel"` at the root |
| `channels: []` | `200` | `undeliverable` | `[]` — nothing is attempted |
| `channels: ["fax"]` | `422` | — | rejected before any kernel call |
| an unknown channel mixed with valid ones | `422` | — | **no** notification is created |

Error (`422`), nothing is sent and the inbox stays empty:

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "errorCode": "NOTIFY_CHANNEL_UNKNOWN",
  "code": "NOTIFY_CHANNEL_UNKNOWN",
  "statusCode": 422,
  "message": "Canal de notification inconnu."
}
```

### `POST /api/notify/preview`

Body: `{template?, name?}`. Defaults to `welcome` and no variables. This is the
non-destructive twin of `welcome`: it never sends, and it keeps unresolved
variables visible instead of failing.

```bash
curl -X POST http://localhost:5745/api/notify/preview \
  -H 'content-type: application/json' -d '{"name":"Grace"}'
```

```json
{
  "template": "welcome",
  "version": "1.0.0",
  "locale": "fr",
  "subject": "Bienvenue Grace",
  "body": "Bonjour Grace, votre compte est prêt. À bientôt !",
  "missing": [],
  "deprecated": false
}
```

| Request | Status | Body |
| --- | ---: | --- |
| `{"name":"Grace"}` | `200` | `missing: []`, subject/body fully rendered |
| `{}` | `200` | `missing: ["name"]`, `{{name}}` kept in subject **and** body |
| `{"template":"missing"}` | `404` | `errorCode: "NOTIFY_TEMPLATE_NOT_FOUND"` |

### `GET /api/notify/templates`

```json
{
  "count": 1,
  "templates": [{
    "name": "welcome",
    "category": "transactional",
    "channels": ["email", "in-app"],
    "variables": ["name"],
    "currentVersion": "1.0.0",
    "versions": [{"version": "1.0.0", "status": "active", "locale": null}]
  }]
}
```

### `POST /api/notify/preferences`

Body: `{userId?, channel?, category?, enabled?}`. Defaults: `userId`
`"user-1"`, `channel` `"in-app"`, `category` `"transactional"`, `enabled`
`false`.

| Request | Status | Body / effect |
| --- | ---: | --- |
| `{"channel":"in-app","enabled":false}` | `200` | preference stored, in-app becomes `skipped` on the next send |
| same `userId`+`channel`+`category` again | `200` | **same `id`** updated, no duplicate |
| `{"channel":"fax"}` | `422` | `errorCode: "NOTIFY_PREFERENCE_INVALID"` |

The upsert key is `userId + channel + category`, so toggling a preference back
and forth keeps one record and one id:

```json
{"id":"5b43…","userId":"user-1","channel":"email","category":"transactional","enabled":true}
```

### `GET /api/notify/inbox`

Query: `userId` (default `"user-1"`).

```json
{
  "unread": 1,
  "count": 1,
  "items": [{
    "id": "2425…",
    "category": "transactional",
    "template": "welcome",
    "status": "sent",
    "read": false,
    "deliveries": [
      {"channel": "email", "status": "sent"},
      {"channel": "in-app", "status": "delivered"}
    ]
  }]
}
```

- Only notifications that included the `in-app` channel appear.
- A user with no in-app notification gets `{"unread":0,"count":0,"items":[]}`.
- An `undeliverable` notification is still listed **and still counts as
  unread**: the kernel stores the in-app notification even when the delivery is
  skipped.

### `POST /api/notify/inbox/:id/read`

Body: `{userId?}` (default `"user-1"`).

| Request | Status | Body |
| --- | ---: | --- |
| existing id, owner | `200` | `{"id":"…","read":true,"readAt":"2026-01-01T12:00:00.000Z"}` |
| same id replayed | `200` | identical `readAt` (write-once, idempotent) |
| unknown id | `404` | `errorCode: "NOTIFY_NOTIFICATION_NOT_FOUND"` |
| another user | `403` | `errorCode: "NOTIFY_PERMISSION_DENIED"`, `read` stays `false` |

After a read, `GET /inbox` reports `unread: 0` while `count` stays `1`.

### `GET /api/notify/health`

```json
{
  "status": "healthy",
  "mode": "single",
  "adapter": "memory",
  "capabilities": ["foundation", "email", "sms", "push", "in-app", "templates", "preferences", "digests"],
  "contractVersion": "1.0.0",
  "migrations": {"applied": 0, "pending": []},
  "counts": {"channels": 4, "providers": 4, "templates": 1, "notifications": 0, "deliveries": 0, "preferences": 0, "digests": 0, "inbound": 0},
  "checks": [{"name": "adapter", "status": "pass"}, "…"]
}
```

`status` is a roll-up of the checks:

| Checks | `status` |
| --- | --- |
| all `pass` | `healthy` |
| at least one `warn`, none `fail` | `degraded` |
| at least one `fail` | `unhealthy` |

Because `GET /health` does not seed anything, a freshly booted kernel answers
`degraded` with `counts.templates: 0` and a `warn` on the `templates` check.
Once any other route has created the template, the same kernel answers
`healthy`.

### Framework error envelope

`HttpException` keeps the Raiton envelope: `error`, `schemaVersion`,
`errorCode` (module code), `code` (same value), `statusCode`, `message`,
`docsUrl`, `hint`, `requestId`. An unknown route answers `404 NOT_FOUND`, a wrong
verb `405 METHOD_NOT_ALLOWED`.

### Module error codes surfaced by this example

| Code | Status | Trigger |
| --- | ---: | --- |
| `NOTIFY_CHANNEL_UNKNOWN` | 422 | `channels` contains an unsupported value |
| `NOTIFY_PREFERENCE_INVALID` | 422 | `channel` outside `email`/`sms`/`push`/`in-app` |
| `NOTIFY_TEMPLATE_NOT_FOUND` | 404 | `preview` on an unknown template |
| `NOTIFY_NOTIFICATION_NOT_FOUND` | 404 | read on an unknown notification id |
| `NOTIFY_PERMISSION_DENIED` | 403 | read by a user who does not own the notification |

## Files

| File | Role |
| --- | --- |
| `source/main.ts` | Builds the `Application` from `raiton.config.ts` (port `5745`, prefix `/api`), registers the OpenAPI plugin outside production and hands the app to `ThreadInterface`. `NotifyPlugin` is discovered through `raiton.artifacts`. |
| `source/controllers/notify.controller.ts` | All seven routes. Maps module errors onto `HttpException(message, status, code)`, rejects unknown channels before calling the kernel, normalises defaults (`name`, `email`, `userId`, `channel`) and reshapes kernel objects into stable JSON (no envelope, no internals). |
| `source/notify/templates.ts` | `ensureTemplate(kernel)` creates the versioned `welcome` template once per kernel (guarded by a `WeakSet`). Declares the typed variable `name`, the channels `email`/`in-app` and the French subject/body. |
| `tests/notify.test.ts` | 19 integration tests through `Application.handle` + `MockReply`; a fresh kernel (`MemoryNotifyAdapter`, frozen clock `2026-01-01T12:00:00Z`) and a fresh app per test. No port is bound. |
| `example.json` | Catalogue metadata: title, description, API names, tags, port, status. |
| `raiton.config.ts` | Project configuration (port, prefix) read by `main.ts`. |
| `README.md` / `README.fr.md` | This contract, mirrored in French. |

## What it shows

- `kernel.notifications.send()` freezes preferences, renders the template and
  records one delivery per requested channel; the returned `status` is `sent`,
  `delivered`, `partial`, `failed` or `undeliverable`.
- Preferences are decided **per channel** before any provider call, so a
  disabled channel produces a `skipped` delivery with an explicit reason instead
  of a silent success.
- Quiet hours are disabled for the demo (`start === end`), which is why the
  frozen clock can send at any time of day.
- `preview()` vs `send()`: the first is tolerant (`missing`, `{{name}}` kept),
  the second is strict — a missing variable becomes a `422`.
- The inbox is a projection of `in-app` notifications, with write-once read
  timestamps.

## Tests

```bash
bun run test
```

The suite is granular on purpose:

- **Delivery** — exact success payload (rendered body, per-channel status), name
  trimming and defaults, unknown channel rejected with no side effect,
  all-channels-disabled → `undeliverable` with two `skipped` deliveries, empty
  channel list → `undeliverable` with no delivery.
- **Preview** — exact payload (`version`, `locale`, `subject`, `body`,
  `missing`, `deprecated`), unresolved variable kept in subject and body, unknown
  template `404`.
- **Templates** — exact versioned listing (`variables`, `currentVersion`,
  version status).
- **Preferences** — `skipped` on the next send, upsert reusing the same id,
  invalid channel `422`.
- **Inbox** — exact payload after a send, isolation between users, read
  decrementing `unread`, replayed read keeping `readAt`, unknown id `404`,
  foreign user `403` without side effect.
- **Health** — `degraded` before the template exists, `healthy` with all checks
  `pass` afterwards.

## Useful commands

```bash
bun raiton notify doctor
bun raiton notify template list --json
bun raiton routes
```

## Next steps

- [`22-storage`](../22-storage) — object storage, presigned URLs and quotas.
- [`24-vault-module`](../24-vault-module) — envelope encryption for the secrets
  a notification provider needs.
