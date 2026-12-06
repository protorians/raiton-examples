# 29 — Domain kits

**English** | [Français](./README.fr.md)

Raiton kits: a vertical assembly of generic modules plus its own capabilities,
resources, compliance, installation and scaffold. The example exposes the kit
registry over HTTP and turns every kit failure into a stable status code.

- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5729`, global prefix `/api`

## Run

```bash
bun install
bun run dev:kits
# http://localhost:5729/api/kits
```

## Routes

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/kits` | Registered kits, sorted by name, with their installation status |
| `GET` | `/api/kits/:name/scaffold` | Three generated files for a kit (`--dry-run` equivalent) |
| `POST` | `/api/kits/:name/install` | Installs a kit and resolves its capabilities |

```bash
curl http://localhost:5729/api/kits
curl -X POST http://localhost:5729/api/kits/commerce/install \
  -H 'content-type: application/json' \
  -d '{"capabilities":{"catalog":true,"checkout":true}}'
```

## HTTP contract

### `GET /api/kits`

`200` with `{kits: [...]}`, sorted by `name`. Each entry has exactly these keys:

| Field | Type | Notes |
| --- | --- | --- |
| `name` | `string` | Registry key |
| `version` | `string?` | Declared version |
| `description` | `string?` | Declared description |
| `requires` | `string[]` | Generic modules the kit assembles; always an array |
| `compliance` | `string[]` | e.g. `["PCI-DSS"]` |
| `capabilities` | `KitCapability[]` | `{name, requires?, default?, description?}` |
| `resources` | `KitResource[]` | `{name, kind}`, `kind` ∈ `entity`, `workflow`, … |
| `status` | `"registered" \| "installed" \| "failed"` | Local installation state |
| `installed` | `boolean` | `status === "installed"` |

A kit can be registered and never installed: the registry is global, the
installation state belongs to the service.

### `GET /api/kits/:name/scaffold`

| Request | Status | Body |
| --- | ---: | --- |
| `GET /api/kits/commerce/scaffold` | `200` | `{"kit":"commerce","files":[…]}` |
| `GET /api/kits/unknown/scaffold` | `404` | `errorCode: "KIT_NOT_FOUND"` |

`files` always contains three entries, in this order:

```json
[
  {"path": "source/commerce/commerce.kit.ts", "content": "import {defineKit} …"},
  {"path": "source/commerce/README.md", "content": "# commerce …"},
  {"path": "source/commerce/resources/.gitkeep", "content": ""}
]
```

The scaffold is pure: nothing is written to disk, so it is safe to preview.
The directory is the kebab-case form of the kit name (`"Billing Center"` →
`source/billing-center/…`), and `version`/`description` lines are omitted when
the kit does not declare them.

### `POST /api/kits/:name/install`

Body: `{"capabilities"?: string[] | Record<string, boolean>}`. An empty body is
accepted and means “use the declared defaults”.

| Request | Status | Body | Notes |
| --- | ---: | --- | --- |
| `{"capabilities":{"catalog":true,"checkout":true}}` | `200` | `state.capabilities = ["catalog","checkout"]` | Explicit object selection |
| `{}` | `200` | `state.capabilities = ["catalog","checkout"]` | `subscriptions` is `default: false` |
| `{"capabilities":["subscriptions"]}` | `200` | `state.capabilities = ["subscriptions"]` | Array selection enables **only** what is listed |
| `{"capabilities":{"catalog":false}}` | `200` | `state.capabilities = ["checkout"]` | Object selection keeps other defaults |
| `{"capabilities":["teleport"]}` | `400` | `errorCode: "KIT_INVALID"` | Capability not declared by the kit |
| unknown kit name | `404` | `errorCode: "KIT_NOT_FOUND"` | Also for `/scaffold` |
| `setup()` throws | `500` | `errorCode: "KIT_INSTALL_FAILED"` | The failed state stays visible in `GET /api/kits` |
| `{"capabilities":{"checkout":true,"catalog":false}}` | `200` | `state.capabilities = ["checkout"]` | `requires` is declarative, not enforced |

The successful body is `{"state": KitState}`:

```json
{
  "state": {
    "name": "commerce",
    "status": "installed",
    "definition": {"name": "commerce", "version": "0.1.0", "…": "…"},
    "capabilities": ["catalog", "checkout"]
  }
}
```

`definition.setup` is a function, so it never appears in the JSON. A failed
state also carries `error` (the thrown message).

## Capability resolution

`resolveKitCapabilities(kit, selection)` is the single source of truth:

| Selection | Enabled capabilities |
| --- | --- |
| absent | Every capability declared `default: true` |
| `["a", "b"]` | Exactly `a` and `b`; defaults are ignored; an undeclared name throws `KIT_INVALID` |
| `{a: true}` | For each declared capability: `selection[name] ?? capability.default === true`; unknown keys are ignored |
| `undefined` value inside the object | `undefined ?? default` → the default applies |

Declared `requires` (on capabilities **and** on the kit) is documentation: it
neither enables a dependency nor refuses an inconsistent selection. Enforce it
in `setup()` when the domain needs it.

## Error envelope

Every `HttpException` thrown by the controller is rendered by the router:

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "KIT_NOT_FOUND",
  "errorCode": "KIT_NOT_FOUND",
  "statusCode": 404,
  "message": "Kit inconnu : unknown",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/kits/",
  "hint": "…",
  "requestId": "…"
}
```

`code` and `errorCode` carry the same stable string; `message` is the French
human message. A framework-level 404 (unknown route) uses the same envelope
with `code: "NOT_FOUND"`.

## Try it

```bash
curl -s http://localhost:5729/api/kits | jq '.kits[] | {name, status, installed}'
# {"name":"commerce","status":"registered","installed":false}
# {"name":"helpdesk","status":"registered","installed":false}

curl -s -X POST http://localhost:5729/api/kits/commerce/install -H 'content-type: application/json' -d '{}'
# {"state":{"name":"commerce","status":"installed","capabilities":["catalog","checkout"],…}}

curl -s -X POST http://localhost:5729/api/kits/commerce/install -H 'content-type: application/json' -d '{"capabilities":["subscriptions"]}'
# {"state":{"name":"commerce","status":"installed","capabilities":["subscriptions"],…}}

curl -i -X POST http://localhost:5729/api/kits/commerce/install -H 'content-type: application/json' -d '{"capabilities":["teleport"]}'
# HTTP/1.1 400 Bad Request
# {"error":true,…,"code":"KIT_INVALID","statusCode":400,"message":"Kit \"commerce\" does not declare capability \"teleport\"",…}

curl -i -X POST http://localhost:5729/api/kits/nope/install -H 'content-type: application/json' -d '{}'
# HTTP/1.1 404 Not Found
# {"error":true,…,"code":"KIT_NOT_FOUND",…}

curl -s http://localhost:5729/api/kits/helpdesk/scaffold | jq -r '.files[].path'
# source/helpdesk/helpdesk.kit.ts
# source/helpdesk/README.md
# source/helpdesk/resources/.gitkeep
```

## What this example shows

- `source/main.ts` — bootstrap: builds the `Application` from `raiton.config.ts`,
  imports `source/kits/index.ts` so the functional kit is registered before the
  scanner runs, and registers the OpenAPI plugin outside production.
- `source/kits/commerce.kit.ts` — class kit: `@Kit()` with `requires`,
  capabilities (`catalog` default, `checkout` requiring `catalog`,
  `subscriptions` off by default), resources and `compliance: ["PCI-DSS"]`.
  `setup()` publishes a `CatalogDescriptor` under the `commerce:catalog` token
  and reads `context.enabledCapabilities`.
- `source/kits/helpdesk.kit.ts` — functional kit: `defineKit()` freezes the
  definition and normalises `capabilities`, `requires`, `resources` and
  `compliance` into arrays.
- `source/kits/index.ts` — `KitRegistry.register(helpdeskKit)`: `@Kit()`
  registers itself at import time, `defineKit()` does not.
- `source/kits/kit.service.ts` — the only place that talks to
  `installKit()`/`scaffoldKit()`. It keeps `Map<string, KitState>`, merges it
  into `list()`, maps `KitError("KIT_INVALID")` to `400` and a `failed` state to
  `500 KIT_INSTALL_FAILED`, and factorises the `404 KIT_NOT_FOUND`.
- `source/controllers/kits.controller.ts` — three thin routes; the controller
  never resolves capabilities itself.
- `tests/kits.test.ts` — 18 integration/unit tests: metadata, registry order,
  resolution matrix, installation state machine, scaffold shape, and the four
  HTTP status codes.

## Key concepts

### `@Kit()` class versus `defineKit()`

`@Kit()` makes the class a singleton injectable, stores its metadata and
registers `kitFromConstruct(Class)` immediately. `defineKit()` validates and
freezes a plain object. Both produce the same `KitDefinition`; only the class
form can run injected `setup()`.

### Installation is a state machine

`installKit()` never throws for a broken `setup()`: it returns
`{status: "failed", error}`. It publishes `services.set(kit.name, kit)` **after**
a successful `setup()`, so a failed kit never overwrites the token. The service
decides how that state maps to HTTP — `500` here, with the state kept in
`list()`.

### Service tokens

A kit publishes under `<kit>:<feature>` (here `commerce:catalog`) and is itself
reachable under its bare name (`commerce`). `installKit()` accepts any locator
with `get`/`set`/`has`, so a `Map` works in tests without a container.

### Scaffold is pure

`scaffoldKit(name | definition)` returns content, never touches the filesystem.
That is what makes `raiton kit new … --dry-run` and the HTTP endpoint safe.

## Tests

```bash
bun run test
```

- **Declaration** — metadata, resource names and kinds, registry ordering, frozen
  definition.
- **Capabilities** — defaults, array selection, object selection, ignored unknown
  keys, `KIT_INVALID` for an undeclared name, duplicate and empty declarations.
- **Installation** — services published, `failed` state without service
  publication, `registered → installed` transition.
- **Scaffold** — exact file list and content, kebab-case directory, omitted
  optional lines.
- **HTTP** — list shape, default/array/object installs, `400`, `404`, `500`.

## Useful commands

```bash
bun run test
bun raiton kit new commerce --dry-run
bun raiton inspect --json
```

See also: [`30-hooks`](../30-hooks) for the hook phases that wrap these handlers.
