# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
- `dev:studio`, `test:studio`, `cli:studio`, `studio:doctor` and `studio:serve`
  root scripts.

### Changed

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

### Fixed

- `31-studio`: `raiton-studio.config.json` enables the same capabilities as
  `raiton.config.ts` and the README (`crud`, `data-explorer`, `inspectors`,
  `playground`, `seeds`); the generated file no longer enables the planned
  capabilities, so `STUDIO_CAPABILITY_DISABLED` is honoured again.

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
[0.2.0]: https://github.com/protorians/raiton-examples/commits/main
