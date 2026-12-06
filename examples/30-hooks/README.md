# 30 — Hooks

**English** | [Français](./README.fr.md)

Raiton hooks come in two flavours: lifecycle hooks (`onRequest`, `onResponse`,
…) that wrap every request, and artifact hooks (`Before`, `Around`, `After`,
`OnError`) that observe one method of one `@Hookable` class without changing its
arguments or its result.

- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5730`, global prefix `/api`

## Run

```bash
bun install
bun run dev:hooks
# http://localhost:5730/api/welcome/Ada
```

## Routes

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/welcome/:name` | Greeting observed by both hook classes |
| `GET` | `/api/welcome/error/boom` | `400` observed by `OnError` |
| `GET` | `/api/welcome/silent/:name` | Method excluded from `@Hookable({include})` |

```bash
curl http://localhost:5730/api/welcome/Ada
curl -i http://localhost:5730/api/welcome/error/boom
curl http://localhost:5730/api/welcome/silent/Grace
```

## HTTP contract

| Request | Status | Body | Hook phases |
| --- | ---: | --- | --- |
| `GET /api/welcome/Ada` | `200` | `{"message":"Bonjour Ada"}` | `Before` ×2, `Around` ×2, `After` ×2 |
| `GET /api/welcome/error/boom` | `400` | `{"error":true,"errorCode":"DEMO_HOOK_FAILURE",…}` | `Before`, `Around`, `OnError` ×2 |
| `GET /api/welcome/silent/Grace` | `200` | `{"message":"Silencieux Grace"}` | none |
| `GET /api/nope` | `404` | `{"code":"NOT_FOUND",…}` | none (lifecycle only) |
| `POST /api/welcome/Ada` | `405` | `allowed: ["GET"]` | none (lifecycle only) |

The `400` body of `fail` is the standard router envelope, produced by
`HttpException("Échec simulé pour le hook OnError", 400, "DEMO_HOOK_FAILURE")`:

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "DEMO_HOOK_FAILURE",
  "errorCode": "DEMO_HOOK_FAILURE",
  "statusCode": 400,
  "message": "Échec simulé pour le hook OnError",
  "docsUrl": "…",
  "hint": "…",
  "requestId": "…"
}
```

## Execution order

Two hook classes observe `WelcomeController`:

- `WelcomeHook` — `@HookFor(WelcomeController, {priority: 10})`, four phases on
  `greet` and three on `fail`.
- `PriorityHook` — `@HookFor(WelcomeController)` with per-phase priorities
  (`@Before("greet", {priority: 20})`, `@Around("greet", {priority: -20})`, …).
  A phase priority always wins over the `@HookFor` default.

```text
Before   ascending priority        10 WelcomeHook → 20 PriorityHook
  Around ascending priority        -20 PriorityHook (outermost) → 10 WelcomeHook
    method
  After  descending priority       10 WelcomeHook → -20 PriorityHook
OnError  ascending priority        -20 PriorityHook → 10 WelcomeHook
```

Observed phase sequence for `GET /api/welcome/Ada`:

```text
lifecycle:onRequest
hook:before                  (WelcomeHook, 10)
hook:priority:before:late    (PriorityHook, 20)
hook:priority:around:outer:start
hook:around:start
handler
hook:around:end
hook:priority:around:outer:end
hook:after
hook:priority:after:late
lifecycle:onResponse
```

For `GET /api/welcome/error/boom` the `finally` of every `Around` still runs and
the two `OnError` handlers see the error before it is rethrown:

```text
lifecycle:onRequest
hook:before:fail
hook:around:fail:start
handler:fail
hook:around:fail:end
hook:priority:error:early   (PriorityHook, -20)
hook:error                  (WelcomeHook, 10)
lifecycle:onResponse
```

## Artifact hook contract

| Rule | Behavior |
| --- | --- |
| `Before` / `After` | Cannot interrupt the method and cannot replace `ctx.args` or the result |
| `Around` | Must call `next()` exactly once; `0` or `2` calls raise `HOOK_AROUND_INVALID` |
| `OnError` | Observes the error, may throw a replacement, never swallows it here |
| `include` | A declaration on a method outside `include` is ignored silently (no diagnostic) |
| Duplicate | One declaration per `(hook, target, method, phase)`; the last one replaces the first and keeps its original order slot |
| Error policy | `exceptionPolicy` resolves phase → hook → target method → target (here `propagate` everywhere) |

`chainFor(WelcomeController, "greet")` returns the compiled chain with `before`,
`around`, `after` and `errors` already in execution order — that is the cheapest
way to assert priorities without running a request.

## Manifest and diagnostics

`app.artifactHooks.manifest()` returns one entry per mounted declaration:

```json
{
  "hook": "WelcomeHook",
  "target": "WelcomeController",
  "method": "greet",
  "phase": "before",
  "priority": 10,
  "exceptionPolicy": "propagate",
  "origin": "scan"
}
```

`file`, `package` and `module` are added only when the hook was mounted from a
scanner path or a package. The manifest is sorted by target, method, phase and
then priority **ascending**; `After` execution order is the reverse of that list.

`app.artifactHooks.diagnosticsList()` collects stable codes instead of crashing
startup. `HOOK_TARGET_NOT_HOOKABLE` (severity `error`) fires when `@HookFor()`
points to a class without `@Hookable()`:

```json
{
  "code": "HOOK_TARGET_NOT_HOOKABLE",
  "severity": "error",
  "message": "@HookFor(PlainService) cannot be mounted because PlainService is not decorated with @Hookable()",
  "action": "Decorate the target class with @Hookable() or remove the @HookFor() hook.",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/hooks/",
  "target": "PlainService",
  "origin": "scan"
}
```

Other codes: `HOOK_METHOD_UNKNOWN`, `HOOK_METHOD_UNSUPPORTED`,
`HOOK_TARGET_NOT_MOUNTED`, `HOOK_DUPLICATE`, `HOOK_PRIORITY_INVALID`,
`HOOK_AROUND_INVALID`, `HOOK_HOOKABLE_METHOD_INVALID`.

## What this example shows

- `source/controllers/welcome.controller.ts` — `@Controllable("/welcome")` and
  `@Hookable({include: ["greet", "fail"], exceptionPolicy: "propagate"})`.
  `silent` is a normal route that stays outside the hook surface; the controller
  has no reference to any hook.
- `source/hooks/welcome.hook.ts` — one class, all four phases, class priority
  `10`; `Around` uses `try/finally` so the end marker is recorded on failure too.
- `source/hooks/priority.hook.ts` — second class on the same target: explicit
  per-phase priorities, the outermost `Around`, an `OnError` that runs before
  the `10` one, and a `@Before("silent")` that the `include` filter drops.
- `source/plugins/lifecycle-audit.plugin.ts` — `@Plugin` calling
  `scope.addHook("onRequest")` and `"onResponse"`; unlike artifact hooks these
  fire for 404/405 too, and read `context.state.responseStatus`.
- `source/audit/hook-audit.service.ts` — singleton journal (`record`, `trail`,
  `phases`, `clear`) injected into hooks, plugin and controller, so one ordered
  array proves the whole sequence.
- `tests/hooks.test.ts` — 10 tests through `Application.handle`: exact phase
  arrays, compiled chain order, manifest fields, duplicate replacement,
  exclusion, diagnostic, and 404/405 observation.

## Key concepts

### Observational, not adversarial

Artifact hooks do not wrap the return value: `After` receives `(ctx, result)`
and `ctx.result` is the canonical source. Nothing can rewrite what the client
sees, which keeps authorisation and business invariants inside the handler.

### Compilation happens once

`app.artifactHooks.mountHookClass()` records declarations and `apply()` compiles
their chains; `compileController()` then builds the route with a reference to the
chain. Hooks are therefore resolved at startup, not per request, and HMR updates
the chain in place instead of re-registering routes.

### Lifecycle vs artifact

Lifecycle hooks live on a `PluginScope`, run around routing, and see every
request (404, 405, errors). Artifact hooks are bound to a class and a method and
only exist when that class is mounted and `@Hookable`.

### `Around` nesting

`Around` hooks form a middleware stack ordered by ascending priority: the lowest
priority starts first and ends last. Because `next` is dispatched through an
index cursor, calling it twice (or after unwinding) raises
`HOOK_AROUND_INVALID` instead of double-executing the handler.

### What lifecycle hooks can see

`context.req.method` is always populated; `context.state.responseStatus` is only
set once the router resolved a response. For a framework 404 raised before any
handler, this example's `onResponse` hook therefore still records `200` — the
HTTP status the client receives is still `404`. Read the reply object directly if
the exact wire status matters.

## Tests

```bash
bun run test
```

- **Single-hook order** — exact seven-phase array for `greet`, argument and result
  payloads seen by `Before` and `After`.
- **Priorities** — exact eleven-phase array, plus `chain.before/around/after`
  execution order for two hook classes.
- **Errors** — exact eight-phase array, `400` envelope and `DEMO_HOOK_FAILURE`.
- **Manifest** — one entry per declaration, exact fields of `greet:before`,
  per-phase priority lists.
- **Duplicates** — the second `@Before("greet")` of one class replaces the first
  and there is no diagnostic.
- **Exclusion** — the `silent` route works, records no hook phase, is absent
  from `methodsFor()` and from the manifest.
- **Diagnostics** — `HOOK_TARGET_NOT_HOOKABLE` with its message, action, target
  and origin.
- **404** — only lifecycle phases, framework `NOT_FOUND` envelope.
- **405** — `POST /api/welcome/Ada` answers `405` with `allowed: ["GET"]` and still
  records only the two lifecycle phases.

## Useful commands

```bash
bun run test
bun raiton hooks list --json
bun raiton hooks check --json
```

See also: [`29-kits`](../29-kits) for the code these hooks observe.
