# 18 — Compliance

**English** | [Français](./README.fr.md)

Executable compliance with **`@raiton/compliance`**: data classification,
PII masking, module hooks, a complete DSR (access request) with evidence,
retention policies under legal hold, and data-residency transfer decisions.

- Module: `@raiton/compliance` `0.0.1`
- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5742`, global prefix `/api`

## Run

```bash
bun install                # from the repository root
bun run dev:compliance     # from the repository root
# or
cd examples/18-compliance && bun run dev
```

The server listens on **http://localhost:5742** with the `/api` prefix. Open
<http://localhost:5742/api/docs> in development to browse the OpenAPI page.

## Routes

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/compliance/classify` | Classify a PII email and mask it with the policy |
| `POST` | `/api/compliance/dsr` | Open, verify and process a DSR (`access`, `erasure`, …) |
| `POST` | `/api/compliance/retention` | Declare a policy, execute it, extend it under hold, resume |
| `POST` | `/api/compliance/residency/transfer` | Check and record a cross-region transfer |
| `GET` | `/api/compliance/health` | Kernel health, adapter and capabilities |
| `GET` | `/api/docs` | OpenAPI page (non-production only) |
| `GET` | `/api/docs/json` | Raw OpenAPI document (non-production only) |

## HTTP contract

### `POST /api/compliance/classify`

| Request body | Status | Response | Notes |
| --- | ---: | --- | --- |
| `{"email":"ada@example.com"}` | `200` | `{"level":"pii","masking":"email","original":"ada@example.com","masked":"a***@example.com"}` | Masking strategy comes from the classification record |
| `{"email":"   "}` | `200` | same with `original: "ada@example.com"` | Empty/whitespace input falls back to the demo subject |
| `{}` | `200` | same with `original: "ada@example.com"` | `email` is optional |

### `POST /api/compliance/dsr`

| Request body | Status | Response | Notes |
| --- | ---: | --- | --- |
| `{"requesterId":"ada"}` | `200` | `{"id":"<uuid>","type":"access","status":"completed","complete":true,"itemCount":2,"modules":["crm"],"checksum":"sha256:<64 hex>","format":"json","truncated":false,"exceptions":[]}` | Open → verify → process |
| `{"requesterId":"ada","format":"csv"}` | `200` | same with `"format":"csv"` and a different checksum | The export payload is CSV, the envelope stays JSON |
| `{"requesterId":"ada","type":"erasure"}` | `200` | `{"status":"completed","complete":true,"itemCount":0,"modules":[],"checksum":null,"format":null,…}` | Erasure deletes 2 CRM rows, no export file |
| `{"requesterId":"ada","verify":false}` | `403` | `{"error":true,"code":"COMPLIANCE_DSR_IDENTITY_REQUIRED","statusCode":403,…}` | `dsr.identityVerification` is enforced by the kernel |
| `{"type":"rectification"}` | `422` | `{"error":true,"code":"COMPLIANCE_DSR_TYPE_INVALID","statusCode":422,…}` | Allowed types: `access`, `erasure`, `portability`, `objection` |

### `POST /api/compliance/retention`

| Request body | Status | Response | Notes |
| --- | ---: | --- | --- |
| `{"resourceId":"ada"}` | `200` | `{"policy":{"name":"crm-customers","durationDays":30,"action":"delete",…},"executed":{"status":"executed","affected":1,"hook":"crm"},"extended":{"status":"extended","message":"Conservation prolongée : litigation","dueAt":"<ISO>"},"afterRelease":{"status":"executed","affected":1,"hook":"crm"},"hold":{"activeBeforeRelease":true,"activeAfterRelease":false}}` | Tracks two executions and walks the whole lifecycle |
| `{"resourceId":"bob","holdReason":"tax-audit"}` | `200` | `extended.message: "Conservation prolongée : tax-audit"` | Custom hold reason |
| `{"durationDays":0}` | `422` | `{"error":true,"code":"COMPLIANCE_RETENTION_DURATION_INVALID","statusCode":422,…}` | Bounds: `1 ≤ durationDays ≤ 3650` |
| `{"durationDays":3651}` | `422` | same code | Upper boundary is exclusive |

### `POST /api/compliance/residency/transfer`

The controller declares one rule once per kernel: `region: "eu"`,
`allowedRegions: ["eu","ca"]`, `deniedRegions: ["us"]`, no default basis.

| Request body | Status | Response | Notes |
| --- | ---: | --- | --- |
| `{"toRegion":"ca"}` | `200` | `{"approved":true,"reason":"allowed-region","fromRegion":"eu","toRegion":"ca",…}` | Explicitly allowed destination |
| `{"toRegion":"us"}` | `403` | `{"error":true,"code":"COMPLIANCE_RESIDENCY_TRANSFER_DENIED","statusCode":403,…}` | Explicitly denied destination |
| `{"toRegion":"br"}` | `422` | `{"error":true,"code":"COMPLIANCE_RESIDENCY_BASIS_REQUIRED","statusCode":422,…}` | No rule, no basis |
| `{"toRegion":"br","legalBasis":"scc"}` | `200` | `{"approved":true,"reason":"transfer-basis","legalBasis":"scc",…}` | Caller-supplied basis is recorded |

### `GET /api/compliance/health`

| Status | Response |
| ---: | --- |
| `200` | `{"adapter":"memory","capabilities":["foundation","data-classification","retention","dsr","policies","evidence","reports","frameworks","data-residency"],…}` |

Errors thrown by the module are mapped once in the controller
(`moduleError`): the module `code` is kept and its `status` becomes the HTTP
status. They use the framework envelope:

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "COMPLIANCE_DSR_IDENTITY_REQUIRED",
  "statusCode": 403,
  "message": "L'identité du demandeur doit être vérifiée.",
  "docsUrl": "…",
  "hint": "…",
  "requestId": "…"
}
```

## Try it

```bash
curl -X POST http://localhost:5742/api/compliance/classify \
  -H 'content-type: application/json' \
  -d '{"email":"ada@example.com"}'
# {"level":"pii","masking":"email","original":"ada@example.com","masked":"a***@example.com"}

curl -X POST http://localhost:5742/api/compliance/dsr \
  -H 'content-type: application/json' \
  -d '{"requesterId":"ada"}'
# {"id":"…","type":"access","status":"completed","complete":true,"itemCount":2,
#  "modules":["crm"],"checksum":"sha256:…","format":"json","truncated":false,"exceptions":[]}

# Identity policy is enforced by the kernel: no verification, no export
curl -i -X POST http://localhost:5742/api/compliance/dsr \
  -H 'content-type: application/json' \
  -d '{"requesterId":"ada","verify":false}'
# HTTP/1.1 403 Forbidden
# {"error":true,…,"code":"COMPLIANCE_DSR_IDENTITY_REQUIRED","statusCode":403,…}

# Retention: executed, then extended under legal hold, then resumed
curl -X POST http://localhost:5742/api/compliance/retention \
  -H 'content-type: application/json' \
  -d '{"resourceId":"ada"}'
# {"policy":{"name":"crm-customers","durationDays":30,"action":"delete",…},
#  "executed":{"status":"executed","affected":1,"hook":"crm"},
#  "extended":{"status":"extended","message":"Conservation prolongée : litigation","dueAt":"…"},
#  "afterRelease":{"status":"executed","affected":1,"hook":"crm"},
#  "hold":{"activeBeforeRelease":true,"activeAfterRelease":false}}

# Residency: allowed, denied, basis required, basis supplied
curl -X POST http://localhost:5742/api/compliance/residency/transfer \
  -H 'content-type: application/json' -d '{"toRegion":"ca"}'
# {"approved":true,"reason":"allowed-region",…}

curl -i -X POST http://localhost:5742/api/compliance/residency/transfer \
  -H 'content-type: application/json' -d '{"toRegion":"us"}'
# HTTP/1.1 403 Forbidden
# {"error":true,…,"code":"COMPLIANCE_RESIDENCY_TRANSFER_DENIED",…}

curl -X POST http://localhost:5742/api/compliance/residency/transfer \
  -H 'content-type: application/json' -d '{"toRegion":"br","legalBasis":"scc"}'
# {"approved":true,"reason":"transfer-basis","legalBasis":"scc",…}
```

## What this example shows

- `source/main.ts` — bootstrap: builds the `Application` from
  `raiton.config.ts` (prefix `/api`, port `5742`) and registers the OpenAPI
  plugin outside production. The compliance plugin is discovered through the
  `raiton.artifacts` entry of `@raiton/compliance`.
- `source/controllers/compliance.controller.ts` — the HTTP surface. It maps
  module errors once (`moduleError`), defaults request fields, and declares the
  residency rule once per kernel (`ensureResidencyRule`). It never implements
  classification, retention or residency itself.
- `source/compliance/crm.hooks.ts` — the CRM module hooks consumed by the
  kernel: `classify`, `collect`, `erase`, `object` and `retain`. Registration is
  idempotent per kernel (`WeakSet`).
- `tests/compliance.test.ts` — 13 integration tests through
  `Application.handle` with a fresh kernel per test. No port is opened.
- `raiton.config.ts` — `compliance.mode: "single"` and the capability list
  (`data-classification`, `retention`, `dsr`, `policies`, `evidence`,
  `reports`, `frameworks`, `data-residency`).
- `example.json` — catalogue metadata: title, description, features, tags,
  port and status.

## Key concepts

### The kernel never crawls your database

Compliance reads and deletes data only through module hooks. `crm.hooks.ts`
declares what the CRM owns; `collect()` powers access exports, `erase()` powers
erasure, `retain()` powers retention execution. Without a hook the kernel
reports `complete: false` instead of pretending.

### Classification and masking are data, not strings

`classify()` stores a `Classification` record (`level: "pii"`,
`masking: "email"`). `mask()` then applies the stored strategy:
`ada@example.com → a***@example.com`. A value without `@` masks to
`[REDACTED]`.

### Identity verification is a policy, not a controller check

`dsr.open()` starts in `identity-verification`. `dsr.process()` refuses to run
until `verifyIdentity()` succeeded, even if the controller skips the call:
`403 COMPLIANCE_DSR_IDENTITY_REQUIRED`.

### Retention holds extend, they do not delete

An active hold matching the execution (`resourceType`, `resourceId`, optional
`policyId`, not expired) moves it to `status: "extended"`, pushes `dueAt` to
`hold.until` or `now + graceDays`, and records evidence. After
`releaseHold()`, the same execution runs and becomes `executed`.

### Residency decisions are ordered

The rule is resolved per region and tenant, then evaluated in this order:
`deniedRegions` → `allowedRegions`/same region → `transferBasis`/caller basis.
`transfer()` records a `DataTransfer` with evidence before throwing, so a denied
attempt stays auditable.

### Stable error codes

Every failure carries a module code (`COMPLIANCE_*`) with a fixed HTTP status:
`403` identity/tenant/permission, `404` unknown record, `409` conflict,
`422` invalid input, `429` budget. The code never varies with the existence of a
record.

## Tests

```bash
bun run test
```

The suite is granular on purpose:

- **Classification** — exact masked email, exact payload, empty/whitespace and
  missing email defaults.
- **DSR** — full access envelope (checksum `sha256:`, 2 items, `crm`), CSV
  export, erasure without export, `403` without identity, `422` on unknown type.
- **Retention** — executed → extended under hold → resumed after release, hold
  flags, custom hold reason, `422` on duration `0` and `3651`.
- **Residency** — `allowed-region`, `403` denied region, `422` missing basis,
  `200 transfer-basis` with the supplied basis.
- **Health** — adapter and the exact capability list.

## Useful commands

```bash
bun raiton compliance doctor
bun raiton compliance scan --json
bun raiton inspect --json
```

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `403 COMPLIANCE_DSR_IDENTITY_REQUIRED` | The DSR was processed before `verifyIdentity()`, or `verify: false` was sent |
| `422 COMPLIANCE_DSR_TYPE_INVALID` | The type is outside `access`, `erasure`, `portability`, `objection` |
| `retention` returns `extended` where you expect `executed` | An active hold targets the same resource; call `releaseHold()` first |
| `403 COMPLIANCE_RESIDENCY_TRANSFER_DENIED` | The target region is listed in `deniedRegions` |
| `422 COMPLIANCE_RESIDENCY_BASIS_REQUIRED` | The target is not allowed and no `legalBasis` was supplied |
| `500 COMPLIANCE_ADAPTER_MISSING` | The kernel was built without an adapter (`MemoryComplianceAdapter` in tests) |

## Next steps

- [`19-i18n`](../19-i18n) — localized consent notices and DSR emails.
- [`22-storage`](../22-storage) — durable storage for exports and evidence.
