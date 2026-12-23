# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.3] - 2026-12-23

### Added

- `33-gateway` example for `@raiton/gateway`: package bridge discovery through
  `package.json#raiton.artifacts`, seeded in-memory `orders` service, demo
  `GatewayHooks` (`authorizeControlPlane`, `authenticate`, `recordSpan`),
  in-memory `GatewayTransport` and deterministic `resolveHost`, host routes for
  overview, edge decisions, simulation, service tokens and audit, REST control
  plane checks, fail-closed tests and bilingual READMEs.
- `dev:gateway` and `test:gateway` root scripts and the `33-gateway` catalogue
  entries.

## [0.3.2] - 2026-12-23

### Fixed

- `24-vault-module`: `GET /api/vault/audit` now returns entries newest-first, as documented. The memory adapter returns its selected entries in ascending chronological order, so the test was flaky whenever an entry crossed a millisecond boundary; the controller, test and bilingual READMEs now agree on the newest-first order.

## [0.3.1] - 2026-12-23

### Changed

- All examples target `raiton` `6.23.2-beta.51` (manifest dependencies, READMEs, fixtures and workspace version references).

## [0.3.0] - 2026-12-15

### Added

- `32-artifact-bridge` example: local `source/artifacts.bridge.ts`
  (out-of-convention controller, middleware, lifecycle hooks, artifact hook and
  plugin descriptors), package bridge discovery through
  `package.json#raiton.artifacts` with `@raiton/i18n`, bridge inventory endpoint
  and stable diagnostics.
- `dev:artifact-bridge` and `test:artifact-bridge` root scripts.
- `31-studio` example for `@raiton/studio`: fail-closed configuration,
  capability gating, kernel health, typed `StudioAction` events, an in-memory
  audit trail, the `raiton studio` CLI and the built React UI preview.
- `31-studio` full workspace dataset: 7 CRUD resources (orders, customers,
  products, invoices, tickets, users, audit logs), saved views, playground
  history, 6 queues and 42 jobs, events and outbox, 10 agent runs, 10 pipelines,
  debug traces and logs, 30 metric windows, a 9-table project database, 4 seed
  packs, 4 hub projects and an architecture manifest.
- `31-studio` `StudioWorkspacePlugin`: mounts the complete Studio fetch handler
  (SPA + REST + GraphQL + MCP) under `/studio`, and a standalone
  `source/studio/serve.ts` entry point for `bun run studio:serve`.
- `31-studio` multi-tenant demo actors (admin, Acme operator, Globex reader), a
  deterministic hub fetch, a guarded in-memory database adapter and
  `studio.seeds.json` for the CLI `seed` command.
- `dev:studio`, `test:studio`, `cli:studio`, `studio:doctor` and `studio:serve`
  root scripts.

### Changed

- All examples target `raiton` `6.22.0-beta.48`; `31-studio` now depends on the
  published `@raiton/studio` `^0.5.0`.
- `28-vault-runtime`: crypto-shredding now reports `VAULT_KEY_DESTROYED` (`410`)
  and the new `VAULT_KEY_USAGE_MISMATCH` / `VAULT_INVALID_KEY_MATERIAL` errors
  map to `422`.
- `05-middleware-guards`: the global `requestContext` middleware is declared in
  `source/artifacts.bridge.ts` with the `{middleware}` descriptor instead of
  `app.use(...)` in `main.ts`; `raiton.config.ts` points `artifacts.bridge` at
  the file and the tests boot through `BridgeLoader`.
- `11-plugins`: the functional plugins `internalPlugin` and
  `secureInternalPlugin` are declared in `source/artifacts.bridge.ts` with the
  `{plugin}` descriptor instead of `app.register(...)` in `main.ts`.
- `31-studio`: `StudioPlugin` is discovered through
  `package.json#raiton.artifacts`; `main.ts` no longer registers it by hand and
  `raiton.config.ts` pins `artifacts.packageAllowlist` to `@raiton/studio`.
- `31-studio`: the example enables all twelve capabilities, five UI locales,
  observability history and development-only database writes, and documents the
  full seeded workspace instead of the initial capability foundation.
- `31-studio`: `bun run studio:serve` now boots `source/studio/serve.ts` with the
  seeded workspace; the raw CLI server remains available through
  `bun run studio:cli`.

### Fixed

- `31-studio`: `raiton-studio.config.json` enables the same capabilities as
  `raiton.config.ts` and the README (all twelve capabilities, including
  `agent-console`, `pipelines`, `debug-tools`, `observability`, `database`,
  `hub` and `architecture`); capability gating remains fail-closed when a
  capability is disabled.
- `31-studio`: `raiton-studio.config.json` now points `assets.directory` at
  `node_modules/@raiton/studio/dist/ui`, matching `raiton.config.ts`. The CLI
  preview (`bun run studio:serve`) serves the shipped SPA on `5732` instead of
  returning the `503` missing-assets page.
- `31-studio`: the README documents the preview port (`--port 5732` vs the CLI
  default `5711`) and clarifies that `bun run build:ui` only exists in the
  `@raiton/studio` package repository.

## [0.2.0] - 2026-12-05

### Added

- Thirteen new self-contained examples:
  - Bolt integrations: `16-ai` (`@raiton/ai`), `18-compliance`
    (`@raiton/compliance`), `19-i18n` (`@raiton/i18n`), `20-knowledge`
    (`@raiton/knowledge`), `21-notify` (`@raiton/notify`), `22-storage`
    (`@raiton/storage`), `24-vault-module` (`@raiton/vault`) and
    `25-agents-module` (`@raiton/agents`).
  - Framework runtimes: `26-modules`, `27-agent-runtime`,
    `28-vault-runtime`, `29-kits` and `30-hooks`.
- `dev:*` and `test:*` root scripts for every new example.
- Optional `tags` field in `example.json` manifests, surfaced by
  `scripts/catalog.ts`.
- A `CHANGELOG.md` for the catalogue.

### Changed

- Expanded examples `01` to `15`: richer controllers, broader test coverage
  and more descriptive manifests (features, tags), with no port changes.
- Added `diagnostics` and `request-stamp` artefacts to `03-dependency-injection`,
  an `events` HTTP controller to `09-events` and a `receipts` controller to
  `14-queues`.
- Rewrote the root `README.md` in English (prerequisites, catalogue,
  conventions, troubleshooting, roadmap) with a French `README.fr.md`
  translation.
- Added the French `README.fr.md` translation to every example and updated all
  English example READMEs.

[Unreleased]: https://github.com/protorians/raiton-examples/commits/main
[0.3.3]: https://github.com/protorians/raiton-examples/commits/main
[0.3.2]: https://github.com/protorians/raiton-examples/commits/main
[0.3.1]: https://github.com/protorians/raiton-examples/commits/main
[0.3.0]: https://github.com/protorians/raiton-examples/commits/main
[0.2.0]: https://github.com/protorians/raiton-examples/commits/main
