# 32 — Artifact Bridge

**English** | [Français](./README.fr.md)

The **Artifact Bridge** is the preferred integration path for Raiton Bolts and
for any artifact the suffix scanner cannot discover. This example mounts both
sides of the contract:

- a **local bridge** (`source/artifacts.bridge.ts`) that declares a controller
  outside the naming convention, a global middleware, lifecycle hooks, an
  artifact hook and a functional plugin;
- a **package bridge**: `@raiton/i18n` declares `package.json#raiton.artifacts`,
  so its plugin, CQRS handlers and MCP server are discovered and mounted without
  a single line of registration in `source/main.ts`.

The bridge is optional: conventional files (`*.controller.ts`, `*.service.ts`,
…) stay discovered by the suffix scan. It is an explicit allowlist for
everything else.

- Package: `@raiton/i18n` `^0.1.0-beta.1`
- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5734`, global prefix `/api`

## Run

```bash
# From this directory (examples/32-artifact-bridge)
bun install
cp .env.example .env
bun run dev
# http://localhost:5734/api/bridge/inventory
```

From the repository root, use the `dev:artifact-bridge` wrapper:

```bash
bun run dev:artifact-bridge
```

## Routes

Every response also carries the headers added by the bridged middleware:
`x-artifact-bridge: local` and `x-artifact-bridge-request: <uuid>`.

| Method | Path | Success | Mounted by |
| --- | --- | --- | --- |
| `GET` | `/api/reports/summary` | `200` report list | local bridge (`ReportController`, outside the suffix convention) |
| `GET` | `/api/bridge/plugin-audit` | `200` `{plugin, mountedBy}` | local bridge (`{plugin: localAuditPlugin}`) |
| `GET` | `/api/bridge/inventory` | `200` bridge manifest | suffix scan (`*.controller.ts`) |

The inventory returns the resolved bridge state: `file`, `loaded`, discovered
`packages`, `localFiles`, every artifact with its `origin` (`bridge` or
`package`), unresolved entries, diagnostics and bridge/package counts. Paths
are relative: no absolute filesystem path is exposed.

## What is mounted

| File | Role |
| --- | --- |
| `source/artifacts.bridge.ts` | Local bridge: explicit allowlist of the six non-conventional artifacts. |
| `source/legacy/report.handlers.ts` | `ReportController`: a `.controller.ts`-free file, invisible to the suffix scan. |
| `source/bridge/request-stamp.middleware.ts` | `{middleware}` descriptor: global response stamping and request id. |
| `source/bridge/lifecycle.hooks.ts` | `{hook: "onRequest"}` and `{hook: "onResponse"}` descriptors. |
| `source/bridge/report-audit.hook.ts` | `{artifactHook}` descriptor: `@HookFor(ReportController)`. |
| `source/legacy/local-audit.ts` | `{plugin}` descriptor: a `definePlugin` object with its own route and hook. |
| `source/bridge/trail.ts` | Shared trace used by the middleware, hooks and plugin. |
| `source/controllers/bridge.controller.ts` | Conventional controller that exposes the bridge inventory. |
| `source/main.ts` | Bootstraps the application; mounts no plugin or controller by hand. |
| `raiton.config.ts` | `rootDir`, bridge path, package discovery allowlist and the `i18n` block. |
| `package.json` | Requests `@raiton/i18n`, whose own `raiton.artifacts` field drives the package bridge. |

## Local bridge entries

`defineArtifactBridge({artifacts: [...]})` accepts decorated classes, module
specifiers, local paths and four descriptors:

| Entry | Kind | Effect |
| --- | --- | --- |
| `ReportController` | `controller` | Classified by its decorator metadata and compiled like a scanned controller. |
| `{middleware: requestStamp, name: "request-stamp"}` | `middleware` | Added to the global pipeline. |
| `{hook: "onRequest", handler: markRequestStart}` | `hook` | Lifecycle hook, runs once per request. |
| `{hook: "onResponse", handler: auditResponse, priority: 10}` | `hook` | Runs after the response is written, ordered by priority. |
| `{artifactHook: ReportAuditHook, name: "report-audit"}` | `artifact-hook` | Wraps `ReportController.summary` through `@Hookable`. |
| `{plugin: localAuditPlugin, name: "local-audit"}` | `plugin` | Delegates to `application.register(plugin)`. |

The runtime order matters: `BridgeLoader.load()` resolves the manifest,
`mountHooks()` registers the artifact hooks **before** controllers compile,
then `mount()` installs the remaining artifacts. `source/main.ts` never calls
these APIs: `raiton dev`, `build` and `start` drive the bridge for the project.

## Package bridge

`@raiton/i18n` is a direct dependency and declares:

```json
"raiton": {
  "artifacts": "./source/artifacts.ts"
}
```

Raiton inspects direct dependencies only: there is no recursive scan of
`node_modules`. `raiton.config.ts` narrows discovery with
`artifacts.packageAllowlist: ["@raiton/i18n"]`. In `BridgeLoader.state` the
resolved artifacts keep `origin: "package"`, `package: "@raiton/i18n"` and their
module specifier; `raiton artifact` and `raiton inspect` normalise every
non-scanned entry to `origin: "bridge"` and keep the `package` field as the
discriminator. The `I18nPlugin` reads the `i18n` block of `raiton.config.ts`,
uses the in-memory adapter and opens no network connection.

Transitive dependencies are never discovered. A package that wants to expose
artifacts must declare `raiton` as a `peerDependency` and ship executable
JavaScript for the target runtime.

## Idempotence and diagnostics

- Mounted artifacts are keyed by `kind | name | file | package`. Mounting the
  bridge twice (or the scan plus the bridge) keeps the first mount and emits an
  informative `BRIDGE_DUPLICATE_MOUNT` diagnostic.
- Hot reload reconciles only bridge-owned routes, middleware and hooks; scanned
  artifacts remain untouched.
- Stable diagnostics include `BRIDGE_FILE_NOT_FOUND`, `BRIDGE_FILE_INVALID_EXPORT`,
  `BRIDGE_IMPORT_FAILED`, `BRIDGE_MODULE_NOT_FOUND`, `BRIDGE_ENTRY_INVALID`,
  `BRIDGE_ARTIFACT_NOT_FOUND`, `BRIDGE_ARTIFACT_AMBIGUOUS`,
  `BRIDGE_NAME_COLLISION`, `BRIDGE_PACKAGE_FIELD_INVALID`,
  `BRIDGE_HOOK_UNKNOWN`, `BRIDGE_ABI_MISMATCH`, `BRIDGE_RUNTIME_UNSUPPORTED` and
  `BRIDGE_NOT_BUNDLED`. Each one carries an action and a documentation URL.

```bash
bun raiton artifact --dump --json   # scan/bridge origin, kind, package, file
bun raiton inspect --json          # `bridge` section of the manifest
bun raiton why GET /reports/summary   # path without the global prefix
bun raiton doctor                  # bridge diagnostics
```

On Node.js, `raiton build` compiles the bridge to
`.raiton/server/artifacts.bridge.mjs`; `raiton start` runs the compiled file.
Bun imports `source/artifacts.bridge.ts` directly.

## Tests

```bash
bun test
```

The suite covers:

- bridge loading: local file, package discovery, artifact kinds and origins,
  empty `unresolved`, no error diagnostic;
- the `I18nPlugin` discovered through `package.json#raiton.artifacts` is
  registered on the application;
- mounting a controller outside the suffix convention and its artifact hook;
- the middleware header and the lifecycle hooks;
- the bridged plugin route and its own `onResponse` hook;
- the inventory contract, including relative paths only;
- double mounting: the lifecycle hook still runs exactly once per request.

No real credential, network call or database is used.

## Notes

- The bridge is not a replacement for `main.ts`: bootstrap, configuration and
  the OpenAPI plugin stay in `main.ts`.
- Conventional artifacts keep using the suffix scan. Moving everything into the
  bridge would be noise, not a best practice.
- The example is Bun-first. On Node.js, run `bun raiton build` before
  `bun raiton start` so the compiled bridge exists.
- See the framework guide (`docs/user-guide/artifact-bridge.md` in the `raiton`
  package) for the full entry contract and hot-reload behaviour.
