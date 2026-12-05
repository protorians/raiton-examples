# 26 — Modules (framework)

**English** | [Français](./README.fr.md)

Raiton capability-based modules: in-memory adapters, dependencies, lifecycle,
service discovery, health checks and installation configuration.

## Run

```bash
bun install
bun run dev:modules
# http://localhost:5726/api/modules
```

## HTTP contract

| Method | Path | Success | Errors (HTTP status + code) |
| --- | --- | --- | --- |
| `GET` | `/api/modules` | `200` — installed modules (`name`, `status`, `capabilities`, `version`, `installedAt`, `error`) | — |
| `GET` | `/api/modules/health` | `200` — `{modules: {name: ModuleHealth}}` | — |
| `GET` | `/api/modules/:name` | `200` — detail (`adapter`, `config`, `provides`, `requires`, `stoppedAt`, `error`) | `404 MODULE_NOT_FOUND` |
| `GET` | `/api/modules/:name/capabilities` | `200` — `enabled` vs `declared` (`requires`, `default`, `optional`) | `404 MODULE_NOT_FOUND` |
| `POST` | `/api/modules/:name/stop` | `200` — `{name, status: "stopped"}` | `404 MODULE_NOT_FOUND`, `409 MODULE_NOT_INSTALLED` |
| `POST` | `/api/modules/notifications/send` | `200` — `{notification, sent}` | `409 MODULE_NOT_INSTALLED`, `409 MODULE_CAPABILITY_MISSING`, `409 MODULE_SERVICE_MISSING`, `422 INVALID_NOTIFICATION` |
| `POST` | `/api/modules/audit/record` | `200` — `{recorded, entries}` | `409 MODULE_NOT_INSTALLED`, `409 MODULE_SERVICE_MISSING`, `422 INVALID_AUDIT_ENTRY` |

The two service routes are static (`notifications`, `audit`); another module
name falls through to the router's generic `404 NOT_FOUND`. Stop is **not**
idempotent: a second call is `409 MODULE_NOT_INSTALLED`, which distinguishes
"already stopped" from "never existed" (`404`).

### Installation errors (thrown by `ModuleManager.install()`)

| Code | Trigger |
| --- | --- |
| `MODULE_INVALID` | Empty module name, self-dependency, duplicate or empty capability |
| `MODULE_CAPABILITY_MISSING` | Undeclared capability, or a capability whose required capability is explicitly disabled |
| `MODULE_DEPENDENCY_MISSING` | `requires` points to a non-installed module, or the dependency graph has a cycle |
| `MODULE_INSTALL_FAILED` | `adapter.create()` or `setup()` threw; the state becomes `failed` with `error` |

A failed module reports `down`, a stopped module reports `degraded`, an
installed module reports whatever its `health()` / adapter `health()` returns.

### Input rules

- `notifications/send` — `channel` must be `email` or `sms`; `to` and `message`
  are trimmed and must be non-empty. A channel is accepted only when the module
  capability is enabled (`sms` requires `email`).
- `audit/record` — `action` is trimmed and must be non-empty.

## Examples

Inventory and health:

```bash
curl http://localhost:5726/api/modules
```

```json
{
  "modules": [
    {"name": "analytics", "status": "installed", "capabilities": ["events"], "version": "0.1.0", "installedAt": "2026-12-05T20:55:59.256Z"},
    {"name": "audit", "status": "installed", "capabilities": ["trail"], "version": "0.1.0", "installedAt": "2026-12-05T20:55:59.255Z"},
    {"name": "notifications", "status": "installed", "capabilities": ["email", "sms"], "version": "0.1.0", "installedAt": "2026-12-05T20:55:59.255Z"}
  ]
}
```

```json
{
  "modules": {
    "notifications": {"status": "ok", "details": {"from": "noreply@example.com", "sent": 0}},
    "audit": {"status": "ok", "details": {"entries": 0}},
    "analytics": {"status": "degraded", "message": "No analytics endpoint configured", "details": {"endpoint": null}}
  }
}
```

Capabilities — enabled versus declared:

```json
{
  "name": "notifications",
  "enabled": ["email", "sms"],
  "declared": [
    {"name": "email", "requires": [], "default": true, "optional": false, "enabled": true},
    {"name": "sms", "requires": ["email"], "default": false, "optional": false, "enabled": true}
  ]
}
```

Call a module service through HTTP:

```bash
curl -X POST http://localhost:5726/api/modules/notifications/send \
  -H 'content-type: application/json' \
  -d '{"channel":"email","to":"ada@example.com","message":"Bienvenue"}'
```

```json
{
  "notification": {"channel": "email", "to": "ada@example.com", "message": "Bienvenue", "at": "2026-12-05T20:55:59.265Z"},
  "sent": 1
}
```

```bash
curl -X POST http://localhost:5726/api/modules/audit/record \
  -H 'content-type: application/json' \
  -d '{"action":"account.created"}'
```

```json
{"recorded": "account.created", "entries": 1}
```

Boundaries:

```json
{"message": "channel must be \"email\" or \"sms\"", "statusCode": 422, "errorCode": "INVALID_NOTIFICATION", "error": true, "code": "INVALID_NOTIFICATION"}
```

With `notifications` installed as `{capabilities: ["email"]}`, the same `email`
payload succeeds while `{"channel":"sms", …}` returns
`409 MODULE_CAPABILITY_MISSING`.

## File by file

| File | Role |
| --- | --- |
| `source/modules/notifications.module.ts` | `defineModule()` with `email` (default) and `sms` (`requires: ["email"]`), `MemoryNotificationsAdapter` (`send`, `health`, `close`), `notifications:service` and `notifications:adapter` tokens. |
| `source/modules/audit.module.ts` | Class-based `@Module()` singleton: `setup()` registers `audit:service`, `record()`, `trail` getter, `teardown()` clears entries, `health()` reports the count. |
| `source/modules/analytics.module.ts` | `defineModule()` with `events` (default) and `experiments` (`requires: ["events"]`); `MemoryAnalyticsAdapter` returns `degraded` without `endpoint`, `ok` with one. |
| `source/controllers/modules.controller.ts` | Inventory, health, detail, capabilities, stop (`ModuleError` → `409`), and the two service routes resolving tokens from `ModuleManager.current.locator`. |
| `source/main.ts` | Application on port `5726`, prefix `/api`, OpenAPI at `/docs` outside production. |
| `raiton.config.ts` | `modules.install` allowlist, per-module capabilities and options (`notifications.from`, `analytics.endpoint`). |
| `.env.example` | `PORT=5726`, `NODE_ENV=development`; no secret is required. |
| `tests/modules.test.ts` | `createModuleHarness()` isolation, capability resolution, dependency ordering, disabled/already-installed/failed installs, stop cleanup and every HTTP route. |

## Capabilities

`notifications` declares:

```ts
capabilities: [
  {name: "email", default: true},
  {name: "sms", requires: ["email"]},
]
```

Selecting `["sms"]` therefore enables `email` automatically. A contradictory
configuration (`email: false`, `sms: true`) fails with
`MODULE_CAPABILITY_MISSING` before `setup()` runs. Stopping a module calls
`teardown()` then the adapter `close()` and removes `notifications` and
`notifications:adapter` from the locator.

## Tests

```bash
bun run test
```

The suite covers: functional install with adapter and services, capability
prerequisites (including the contradictory object form), dependency ordering,
health `ok`/`degraded`/`down`, class modules and teardown, disabled modules
(`skipped: "disabled"`), idempotent reinstall, missing `requires`, tolerated
`optionalRequires`, `MODULE_INSTALL_FAILED`, dependency cycles, locator cleanup
on stop, HTTP inventory/health/detail/capabilities/stop, notification send with
capability gate and `422` payloads, audit record and every `404`/`409` path.

## Useful commands

```bash
bun run test
bun raiton module list --json
bun raiton module inspect notifications
```
