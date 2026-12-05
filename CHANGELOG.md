# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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
