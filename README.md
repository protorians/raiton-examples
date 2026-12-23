# Raiton Examples

**English** | [Français](./README.fr.md)

A catalogue of integration examples for the **Raiton** backend framework. Every
example is a self-contained Bun project: it can be installed, run, tested and
inspected on its own, without the repository root.

They act as a living reference for wiring a feature into a real application:
HTTP routing, dependency injection, contracts, middleware, authentication, then
the advanced runtime modules (events, queues, sockets, GraphQL, MCP, AI, vault,
agents, hooks…).

- Framework: [`raiton`](https://www.npmjs.com/package/raiton) `6.23.2-beta.51`
- Runtime: **Bun** (`>= 1.4`)
- Bolts used: `raiton-bolts` — `@raiton/auth` (`07-auth-module`),
  `@raiton/ai` (`16-ai`), `@raiton/agents` (`25-agents-module`),
  `@raiton/compliance` (`18-compliance`), `@raiton/gateway` (`33-gateway`),
  `@raiton/i18n` (`19-i18n`), `@raiton/knowledge` (`20-knowledge`),
  `@raiton/notify` (`21-notify`), `@raiton/storage` (`22-storage`),
  `@raiton/studio` (`31-studio`) and `@raiton/vault` (`24-vault-module`)

## Contents

- [Prerequisites](#prerequisites)
- [Quick start](#quick-start)
- [Example catalogue](#example-catalogue)
- [Anatomy of an example](#anatomy-of-an-example)
- [Conventions](#conventions)
- [Running and testing](#running-and-testing)
- [Environment files](#environment-files)
- [The `@raiton/*` modules](#the-raiton-modules)
- [Adding an example](#adding-an-example)
- [Troubleshooting](#troubleshooting)
- [Roadmap](#roadmap)

## Prerequisites

| Requirement | Version | Notes |
| --- | --- | --- |
| Bun | `>= 1.4` | Runtime, package manager and test runner |
| Node.js | `>= 20` | Optional; only some tooling expects it |
| Git | any recent | Needed to clone the repository |

No global Raiton installation is required: the CLI comes from each example's
`raiton` dependency (`bun raiton …`).

## Quick start

```bash
bun install          # installs every workspace example
bun run catalog      # lists the examples with their port and features
bun run test         # runs every example test suite
bun run typecheck    # type-checks every example
```

Run one example:

```bash
bun run dev:hello
# then open http://localhost:5711/api/hello
```

Every example has its own port, so several examples can run at the same time.
Tests are executed **inside each example directory**, because Raiton reads its
configuration and workdir from the current directory.

The machine-readable catalogue is available too:

```bash
bun run catalog -- --json
```

## Example catalogue

| Example | What it demonstrates | Main APIs | Port | Status |
| --- | --- | --- | ---: | --- |
| [`01-hello-world`](./examples/01-hello-world) | Minimal app, first controller, output contract and manual routes | `Application`, `@Controllable`, `@Get`, `@Param`, `@Output`, OpenAPI | 5711 | ready |
| [`02-routing`](./examples/02-routing) | URL parameters, query strings, bodies, HTTP statuses and manual routes | `@Param`, `@Query`, `@Body`, `HttpException`, HTTP methods | 5712 | ready |
| [`03-dependency-injection`](./examples/03-dependency-injection) | Services, repositories and instance lifecycle | `@Injectable`, `@Inject`, `LifetimeEnum`, `onMount`/`onUnmount` | 5713 | ready |
| [`04-validation-contracts`](./examples/04-validation-contracts) | Schema-first input/output validation and stable errors | `@Input`, `@Output`, `@Example`, TypeBox, `VALIDATION_ERROR` | 5714 | ready |
| [`05-middleware-guards`](./examples/05-middleware-guards) | Global middleware bridged locally, controller middleware and a named guard | `artifacts.bridge.ts`, `{middleware}`, `@Middleware`, `createGuardDecoration`, `context.state` | 5715 | ready |
| [`06-auth-jwt`](./examples/06-auth-jwt) | JWT authentication, roles, scopes and public routes | `@Authenticate`, `@Public`, `@Roles`, `@Scopes`, `@CurrentUser` | 5716 | ready |
| [`07-auth-module`](./examples/07-auth-module) | `@raiton/auth`: identities, sessions, organisations and RBAC | `AuthPlugin`, memory adapter, `@Tenant`, `@Can`, `auth` CLI | 5717 | ready |
| [`08-websockets`](./examples/08-websockets) | Real-time chat: namespaces, events and shared state | `@Socket`, `@OnSocketMessage`, `@OnSocketEvent`, `RaitonResponses` | 5718 | ready |
| [`09-events`](./examples/09-events) | Event contracts, subscribers, derived events and projections | `defineEvent`, `@EventSubscriber`, `@OnEvent`, `EventBus`, idempotency | 5719 | ready |
| [`10-scheduler`](./examples/10-scheduler) | Cron, intervals, timeouts, named jobs and a memory queue | `@Scheduler`, `@Cron`, `@Every`, `@Timeout`, `@Task`, `SchedulerManager` | 5720 | ready |
| [`11-plugins`](./examples/11-plugins) | Hooks, middleware, plugin routes, bridged functional plugins and scope composition | `@Plugin`, `PluginScope`, `definePlugin`, `artifacts.bridge.ts`, `{plugin}` | 5721 | ready |
| [`12-mcp`](./examples/12-mcp) | MCP server: tools, prompts, resources and scopes | `@McpServer`, `@McpTool`, `@McpArg`, `@McpResource`, `mcpPlugin` | 5722 | ready |
| [`13-graphql`](./examples/13-graphql) | GraphQL API: types, queries, mutations and validation | `@Resolver`, `@Query`, `@Mutation`, `@Arg`, TypeBox | 5723 | ready |
| [`14-queues`](./examples/14-queues) | Job queues: processors, workers, retries and operations | `@Processor`, `@Process`, `@InjectQueue`, `QueueService` | 5724 | ready |
| [`15-cqrs`](./examples/15-cqrs) | Commands, queries, handlers, idempotency and async | `defineCommand`, `defineQuery`, `@CommandHandler`, `@QueryHandler` | 5725 | ready |
| [`16-ai`](./examples/16-ai) | `@raiton/ai`: gateway, routing, cache and offline provider | `AiPlugin`, `AiRuntime`, `Gateway`, fake provider, cache | 5740 | ready |
| [`18-compliance`](./examples/18-compliance) | `@raiton/compliance`: classification, hooks and DSR | `CompliancePlugin`, classification, masking, DSR, evidence | 5742 | ready |
| [`19-i18n`](./examples/19-i18n) | `@raiton/i18n`: catalogues, ICU and locale negotiation | `I18nPlugin`, catalogs, ICU, `Accept-Language`, fallback | 5743 | ready |
| [`20-knowledge`](./examples/20-knowledge) | `@raiton/knowledge`: ingestion, RAG and citations | `KnowledgePlugin`, `MemoryConnector`, retrieval, citations | 5744 | ready |
| [`21-notify`](./examples/21-notify) | `@raiton/notify`: templates and multi-channel delivery | `NotifyPlugin`, templates, email, in-app, deliveries | 5745 | ready |
| [`22-storage`](./examples/22-storage) | `@raiton/storage`: buckets, uploads and presigned URLs | `StoragePlugin`, buckets, uploads, presigned URLs, quotas | 5746 | ready |
| [`24-vault-module`](./examples/24-vault-module) | `@raiton/vault`: tenant keys and envelope encryption | `VaultPlugin`, keys, envelope encryption, audit | 5747 | ready |
| [`25-agents-module`](./examples/25-agents-module) | `@raiton/agents`: artifacts, tools, planning and traces | `AgentsPlugin`, `@Agent`, `@Tool`, `FakeAgentModel` | 5748 | ready |
| [`26-modules`](./examples/26-modules) | Framework modules: capabilities, adapters, dependencies and health | `defineModule`, `@Module`, `ModuleManager`, `createModuleHarness` | 5726 | ready |
| [`27-agent-runtime`](./examples/27-agent-runtime) | Framework agent runtime: provider, tools, guardrails and traces | `defineProvider`, `@Agent`, `@AgentTool`, `AgentRuntime` | 5727 | ready |
| [`28-vault-runtime`](./examples/28-vault-runtime) | Framework vault: envelope, encrypted fields and crypto-shredding | `VaultRuntime`, `@Encrypted`, `encryptEntity`, `rotate`, `shred` | 5728 | ready |
| [`29-kits`](./examples/29-kits) | Framework business kits: capabilities, resources and scaffold | `@Kit`, `defineKit`, `installKit`, `scaffoldKit` | 5729 | ready |
| [`30-hooks`](./examples/30-hooks) | Lifecycle hooks and observable-object hooks | `@Hookable`, `@HookFor`, `@Before`, `@Around`, `@After`, `@OnError` | 5730 | ready |
| [`31-studio`](./examples/31-studio) | Full contract-driven console with seeded data for all twelve capabilities, embedded SPA/API, tenants, guarded writes, seeds, hub and architecture maps | `@raiton/studio`, `StudioWorkspacePlugin`, `createStudioFetchHandler`, `package.json#raiton.artifacts`, REST, GraphQL, MCP | 5731 | ready |
| [`32-artifact-bridge`](./examples/32-artifact-bridge) | Local and package Artifact Bridge: out-of-convention artifacts, middleware, hooks and Bolt discovery | `defineArtifactBridge`, `BridgeLoader`, `raiton.artifacts`, `{middleware}`, `{hook}`, `{artifactHook}`, `{plugin}` | 5734 | ready |
| [`33-gateway`](./examples/33-gateway) | `@raiton/gateway`: control plane, service registry, edge routing, deny-overrides policies, service identity, fail-closed audit and simulation | `GatewayPlugin`, `GatewayRuntime`, `package.json#raiton.artifacts`, `GatewayHooks`, `edge.handle`, `simulateRoute`, `issueToken` | 5735 | ready |

> Examples `16-ai` to `25-agents-module` integrate the published Bolts
> (`@raiton/ai`, `@raiton/compliance`, `@raiton/i18n`, `@raiton/knowledge`,
> `@raiton/notify`, `@raiton/storage`, `@raiton/vault`, `@raiton/agents`).
> Examples `26-modules` to `30-hooks` cover the framework runtimes
> (`modules`, `agents`, `vault`, `kits`, `hooks`) without a Bolt dependency.
> `31-studio` integrates the published `@raiton/studio` console, discovered
> through `package.json#raiton.artifacts` without a manual `app.register`, and
> mounts a seeded workspace that serves the full SPA and API under `/studio`.
> `32-artifact-bridge` mounts a Bolt through `package.json#raiton.artifacts`
> and adds a local `source/artifacts.bridge.ts` for non-conventional artifacts.
> The same mechanism replaces the manual `app.use` of `05-middleware-guards`
> and the manual `app.register` of `11-plugins` with a local
> `source/artifacts.bridge.ts`.
> `33-gateway` mounts the published `@raiton/gateway` Bolt through
> `package.json#raiton.artifacts`, seeds an in-memory `orders` service through
> the control plane, then drives the edge service with demo hooks and an
> in-memory transport (no network, no database).

## Anatomy of an example

```text
examples/01-hello-world/
├── example.json              # catalogue metadata (title, features, port)
├── package.json              # standalone Bun project
├── raiton.config.ts          # Raiton configuration (port, prefix, artifacts)
├── tsconfig.json             # extends ../../tsconfig.base.json
├── source/
│   ├── main.ts               # Raiton bootstrapper
│   └── controllers/          # artifacts discovered by the scanner
├── tests/
│   └── *.test.ts             # bun:test suites
├── README.md                 # English documentation (default)
└── README.fr.md              # French translation
```

## Conventions

- One example = one directory named `examples/NN-topic`.
- The port is unique and declared in both `example.json` and `raiton.config.ts`.
- Every example has automated tests. Most do not open a port; socket examples
  start a real server on an ephemeral port and close it in `afterAll`.
- The README describes the routes, the errors, the tests and the concepts
  illustrated.
- Code style: 4 spaces, double quotes, no semicolons, TypeScript strict.
- The scanner discovers files by suffix: `.controller.ts`, `.service.ts`,
  `.repository.ts`, `.dto.ts`, `.plugin.ts`, `.socket.ts`, `.scheduler.ts`,
  `.event.ts`, `.subscriber.ts`, `.mcp.ts`, etc.
- Everything the scanner cannot discover — out-of-convention classes,
  middleware, lifecycle hooks, artifact hooks and bridged plugins — goes through
  `source/artifacts.bridge.ts`. Bolts are mounted through
  `package.json#raiton.artifacts`; `source/main.ts` never mounts them by hand.

## Running and testing

```bash
# Every example
bun run test
bun run typecheck

# A single example (by substring)
bun run scripts/test.ts routing
bun run scripts/typecheck.ts

# Inside an example
cd examples/02-routing
bun test
bun x tsc -p tsconfig.json --noEmit
bun raiton routes
bun raiton inspect --json
bun raiton doctor
```

Root scripts follow the `dev:<name>` / `test:<name>` pattern, for example
`bun run dev:routing` and `bun run test:routing`.

## Environment files

Only examples that need secrets ship a `.env.example`:

```bash
cp examples/06-auth-jwt/.env.example examples/06-auth-jwt/.env
cp examples/07-auth-module/.env.example examples/07-auth-module/.env
cp examples/33-gateway/.env.example examples/33-gateway/.env
```

Never commit a real `.env`: it is ignored by Git.

## The `@raiton/*` modules

The Bolt examples consume **published npm versions** declared in each
`package.json` (for example `"@raiton/ai": "^0.3.0"`). They never use a
`workspace:`, `file:` or `link:` dependency. This keeps every example
reproducible and installable on its own.

To test an unreleased module change, publish a prerelease to npmjs
(`0.0.0-next.N`, `0.0.0-beta.N`, …), bump the range in the example, run
`bun install`, then move back to the stable version after publication.

The framework bridge discovers plugins (`AuthPlugin`, `AiPlugin`, …) and module
controllers through the package `raiton.artifacts` field: no manual mounting is
needed in `source/main.ts`.

> `bun raiton build` can stay blocked while a module is consumed as TypeScript
> from `node_modules` (esbuild does not apply `experimentalDecorators` to these
> files). `dev` and `test` work. See
> [`examples/07-auth-module/README.md`](./examples/07-auth-module/README.md).

## Adding an example

1. Copy a nearby example and rename its `package.json`
   (`@raiton-examples/…`).
2. Pick a free port and a global prefix (`/api` by default).
3. Write the controller in `source/controllers/*.controller.ts`.
4. Add tests and the `example.json` metadata.
5. Update the table above, the root scripts, and `README.fr.md`.
6. Verify with `bun install`, `bun run test` and `bun run typecheck`.

Each example's `tsconfig.json` maps Raiton types to the package `build/types`
directory (`paths`). This works around a type mismatch between `raiton/types`
(source) and `raiton/core` (build) in the current beta. Keep these mappings when
adding an example.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `Cannot find module 'raiton'` | Dependencies not installed | `bun install` from the repository root |
| Routes return `404` | Wrong prefix or port | Routes live under `/api`; check `raiton.config.ts` |
| `@raiton/*` module not found | Bolt not published at that range | `npm view @raiton/<name> versions`, then adjust the range |
| Decorators fail in a build | TypeScript sources pulled from `node_modules` | Use `dev`/`test`, or consume a built package |
| Tests pass alone but fail in the suite | Shared port or leaked runtime | Use ephemeral ports and stop runtimes in `afterAll` |

## Roadmap

The catalogue examples are covered:

- `01` → `07`: HTTP foundation, injection, contracts, auth and `@raiton/auth`;
- `08`: WebSockets and per-connection state;
- `09`: events, subscribers and projections;
- `10`: cron/interval/timeout scheduler and named tasks;
- `11`: plugins, hooks and scope composition;
- `12`: MCP server;
- `13`: GraphQL;
- `14`: job queues;
- `15`: CQRS;
- `16-ai`: `@raiton/ai` gateway, routing, cache and offline provider;
- `18-compliance`: PII classification, module hooks and DSR;
- `19-i18n`: catalogues, ICU messages and locale negotiation;
- `20-knowledge`: ingestion, hybrid search and citations;
- `21-notify`: versioned templates and multi-channel delivery;
- `22-storage`: private buckets, uploads and presigned URLs;
- `24-vault-module`: tenant keys and envelope encryption with `@raiton/vault`;
- `25-agents-module`: agent artifacts, tools and traces with `@raiton/agents`;
- `26-modules`: framework modules, capabilities and health checks;
- `27-agent-runtime`: provider, tooled agent, guardrails and traces;
- `28-vault-runtime`: envelope, encrypted fields, signatures and crypto-shredding;
- `29-kits`: business kits, resources, compliance and scaffold;
- `30-hooks`: lifecycle hooks and observable-object hooks;
- `31-studio`: full capability-gated console with a seeded workspace, embedded SPA/API, tenants, guarded database writes, seeds, hub and architecture maps;
- `32-artifact-bridge`: local and package Artifact Bridge discovery, middleware, hooks and bridged plugins;
- `33-gateway`: `@raiton/gateway` control plane, edge routing, policies, identity, audit and simulation.

Future contributions can add focused examples (cache/ETag, observability, CSRF,
HTTPS, SSE, federation, ORM) without changing the catalogue structure.

## Notes

- Raiton is in beta: examples pin a **specific version** to stay reproducible.
  Bump `raiton` in each `package.json` to test a newer release.
- Most tests use `compileController` and `Application.handle`: they open no
  port and stay fast.
- `08-websockets` starts a real Bun server on a free port to test the handshake
  and WebSocket frames; `10-scheduler`, `14-queues` and `15-cqrs` start their
  in-memory runtimes and stop them in `afterAll`.
- Errors follow the stable Raiton catalogue (`VALIDATION_ERROR`,
  `UNAUTHORIZED`, `FORBIDDEN`, etc.). See the framework documentation for the
  full list of codes.
