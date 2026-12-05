# 24 — Vault module

**English** | [Français](./README.fr.md)

Cryptographic vault with **`@raiton/vault`**: tenant keys, AES-256-GCM envelope
encryption, AAD binding, rotation with backwards-compatible decryption, and an
audit trail.

- Framework: `raiton` `6.20.1-beta.42`
- Bolt: `@raiton/vault` (`LocalKmsProvider`, `MemoryVaultAdapter`)
- Runtime: **Bun** (`>= 1.4`)
- Port: `5747`, global prefix `/api`

> This example targets the **module** `@raiton/vault`. The framework-level vault
> example (`28-vault-runtime`) covers `VaultRuntime`, `@Encrypted()` and
> crypto-shredding from `raiton/framework`.

## Run

```bash
bun install            # from the repository root
bun run dev:vault-module
# http://localhost:5747/api/vault/health
```

The local KMS provider and memory adapter are development-only: key material
lives in process memory. In production, register a KMS/HSM provider.

## Routes

| Method | Path | Handler | Description |
| --- | --- | --- | --- |
| `POST` | `/api/vault/encrypt` | `VaultController.encrypt` | Encrypt then decrypt a short plaintext |
| `POST` | `/api/vault/aad` | `aad` | Prove AAD binding: right AAD decrypts, wrong AAD fails |
| `POST` | `/api/vault/keys` | `generateKey` | Generate a tenant key (`encrypt` or `sign`) |
| `GET` | `/api/vault/keys` | `keys` | List tenant keys (metadata only) |
| `GET` | `/api/vault/keys/:alias` | `key` | Key detail with rotation policy and versions |
| `POST` | `/api/vault/rotate` | `rotate` | Rotate `customer-pii`, then decrypt old and new envelopes |
| `GET` | `/api/vault/audit` | `audit` | Audit entries, newest first (`?limit=`) |
| `GET` | `/api/vault/health` | `health` | Kernel health, KMS, key counters |

All routes except `POST /keys` and `GET /health` seed the `customer-pii` key on
first use (`ensureKey`).

## HTTP contract

### `POST /api/vault/encrypt`

Body: `{plaintext?, aad?}` — default plaintext `"ada@example.com"`.

```json
{
  "keyAlias": "customer-pii",
  "keyVersion": 1,
  "algorithm": "aes-256-gcm",
  "aadBound": false,
  "ciphertextPrefix": "vTnoEjwdmUxnFpSyCHzZRa8E",
  "leaked": false,
  "roundtrip": true
}
```

| Body | `aadBound` | Notes |
| --- | --- | --- |
| `{}` | `false` | default plaintext is encrypted and decrypted |
| `{"plaintext":"ada@example.com"}` | `false` | `keyVersion` is the active version |
| `{"plaintext":"…","aad":"customer-42"}` | `true` | the AAD is authenticated with the ciphertext |
| after a rotation | — | `keyVersion` follows the new active version (`2`, `3`, …) |

- `ciphertextPrefix` is the first 24 characters of the base64 ciphertext: the
  full ciphertext never leaves the handler.
- `leaked` is a substring check (`ciphertext.includes(plaintext)`); it is a
  smoke test only and can be a false positive for very short plaintexts, since
  single characters appear in essentially any base64 string.
- `roundtrip` proves `decrypt(encrypt(x)) === x`.

### `POST /api/vault/aad`

Body: `{plaintext?, aad?}` — defaults `"ada@example.com"` / `"customer-42"`.

```json
{
  "aadBound": true,
  "correctAadRoundtrip": true,
  "wrongAadRejected": true,
  "wrongAadCode": "VAULT_DECRYPT_FAILED"
}
```

The handler encrypts once, decrypts with the envelope AAD (success) and decrypts
again with `<aad>-tampered`. The second refusal is **reported**, not thrown, so
one call shows both sides of the authenticated-encryption contract. A wrong AAD
never returns plaintext; the module raises `VAULT_DECRYPT_FAILED` (HTTP `500`).

### `POST /api/vault/keys`

Body: `{alias?, usage?}` — defaults `customer-pii` / `encrypt`.

| Request | Status | Body |
| --- | ---: | --- |
| `{"alias":"session-token","usage":"sign"}` | `200` | `algorithm: "ed25519"`, `currentVersion: 1`, `version: 1` |
| `{"alias":"customer-pii"}` on a fresh kernel | `200` | creates the demo key on demand |
| same alias twice | `409` | `errorCode: "VAULT_KEY_ALIAS_CONFLICT"` |

```json
{
  "id": "1fd57c90-…",
  "alias": "session-token",
  "usage": "sign",
  "algorithm": "ed25519",
  "status": "active",
  "currentVersion": 1,
  "version": 1
}
```

Generation is **not** an upsert: an existing alias is a conflict, never a silent
regeneration. The algorithm is derived from the usage (`encrypt` →
`aes-256-gcm`, `sign` → `ed25519`).

### `GET /api/vault/keys`

```json
{
  "count": 1,
  "keys": [{
    "alias": "customer-pii",
    "usage": "encrypt",
    "algorithm": "aes-256-gcm",
    "status": "active",
    "currentVersion": 1
  }]
}
```

### `GET /api/vault/keys/:alias`

```json
{
  "id": "9cf2155f-…",
  "alias": "customer-pii",
  "usage": "encrypt",
  "algorithm": "aes-256-gcm",
  "status": "active",
  "currentVersion": 1,
  "rotation": {"intervalDays": 90, "graceDays": 7, "autoRotate": false, "reencrypt": false},
  "versions": [{"version": 1, "status": "active", "createdAt": "2026-…Z"}]
}
```

| Request | Status | Body |
| --- | ---: | --- |
| known alias | `200` | metadata and versions; **no key material** |
| unknown alias | `404` | `errorCode: "VAULT_KEY_NOT_FOUND"` |

Lookup is by alias, not by id: the alias is the stable name a caller owns.

### `POST /api/vault/rotate`

```json
{
  "alias": "customer-pii",
  "fromVersion": 1,
  "toVersion": 2,
  "oldEnvelopeVersion": 1,
  "newEnvelopeVersion": 2,
  "oldEnvelopeStillDecrypts": true,
  "status": "active"
}
```

- The handler encrypts **before** rotating, then decrypts that old envelope and
  encrypts a new one, proving rotation is non-breaking.
- Chaining rotations yields `1→2`, `2→3`, …; every previous version becomes
  `deprecated` and the last one is `active`.

### `GET /api/vault/audit`

Query: `limit` (default `20`, capped at `50`). Entries are returned **newest
first**.

```json
{
  "count": 3,
  "entries": [
    {"action": "key.rotate", "outcome": "success", "resourceType": "key", "keyVersion": 2, "occurredAt": "2026-…Z"},
    {"action": "key.use.decrypt", "outcome": "success", "resourceType": "key", "keyVersion": 1, "occurredAt": "2026-…Z"},
    {"action": "key.use.encrypt", "outcome": "success", "resourceType": "key", "keyVersion": 2, "occurredAt": "2026-…Z"}
  ]
}
```

| Request | `count` |
| --- | --- |
| `?limit=3` after one rotation | `3` (newest three) |
| no `limit` after one rotation | `5` — generate, encrypt, rotate, decrypt, encrypt |
| `?limit=abc` or `?limit=0` | same as the default `20` (invalid values fall back) |

Audit actions written by this example: `key.generate`, `key.use.encrypt`,
`key.use.decrypt`, `key.rotate`.

### `GET /api/vault/health`

```json
{
  "status": "healthy",
  "mode": "single",
  "adapter": "memory",
  "kms": "local",
  "capabilities": ["foundation", "keys", "kms", "envelope", "audit"],
  "contractVersion": "1.0.0",
  "keys": {"total": 1, "active": 1},
  "checks": [{"name": "adapter", "status": "pass"}, "…"]
}
```

`health` only observes: on a fresh kernel it reports `keys: {total: 0,
active: 0}`. Once a route has seeded the key, the counters become `1`.

### Error codes surfaced by this example

| Code | Status | Trigger |
| --- | ---: | --- |
| `VAULT_KEY_NOT_FOUND` | 404 | unknown alias |
| `VAULT_KEY_ALIAS_CONFLICT` | 409 | generating an alias that already exists |
| `VAULT_DECRYPT_FAILED` | 500 | AAD mismatch (reported by `/aad`, thrown elsewhere) |

Errors keep the Raiton envelope: `error`, `schemaVersion`, `errorCode`, `code`,
`statusCode`, `message`, `docsUrl`, `hint`, `requestId`.

## Files

| File | Role |
| --- | --- |
| `source/main.ts` | Builds the `Application` from `raiton.config.ts` (port `5747`, prefix `/api`), registers the OpenAPI plugin outside production and hands the app to `ThreadInterface`. `VaultPlugin` is discovered through `raiton.artifacts`. |
| `source/controllers/vault.controller.ts` | All eight routes. Normalises defaults (`plaintext`, `aad`, `alias`, `usage`), maps module errors onto `HttpException(message, status, code)`, exposes only ciphertext prefixes and key metadata, and reports the AAD refusal without throwing. |
| `source/vault/keys.ts` | `ensureKey(kernel)` ensures the `customer-pii` key once per kernel: a `WeakSet` guards the hot path and the alias is listed first, so a key created through `POST /keys` is reused instead of raising `VAULT_KEY_ALIAS_CONFLICT`. |
| `tests/vault.test.ts` | 16 integration tests through `Application.handle` + `MockReply`; a fresh kernel (`MemoryVaultAdapter`, `LocalKmsProvider`) and a fresh app per test. No port is bound. |
| `example.json` | Catalogue metadata: title, description, API names, tags, port, status. |
| `raiton.config.ts` | Project configuration (port, prefix) read by `main.ts`. |
| `README.md` / `README.fr.md` | This contract, mirrored in French. |

## What it shows

- Envelope encryption binds each ciphertext to a key id **and** an immutable key
  version, so rotation never breaks existing data.
- AAD turns the ciphertext into an authenticated blob: the same bytes with a
  different AAD cannot be decrypted.
- Key generation is explicit and conflict-safe; rotation is additive (new
  version, previous one deprecated).
- Every key operation is audited with actor, version and outcome, and no response
  ever contains plaintext or key material.

## Tests

```bash
bun run test
```

The suite is granular on purpose:

- **Encryption** — exact payload and key set, default plaintext, AAD binding,
  ciphertext prefix length, no leaked plaintext, round-trip, new key version
  after rotation.
- **AAD** — exact payload for the default and for a custom AAD/plaintext pair,
  including the `VAULT_DECRYPT_FAILED` code of the tampered attempt.
- **Keys** — exact listing and detail (rotation policy, versions), no key
  material in the payload, unknown alias `404`, `sign` key generated with
  `ed25519`, duplicate alias `409` without creating a second key.
- **Rotation** — exact first rotation payload, chained rotations `2→3`, versions
  `deprecated`/`active`, old envelope still decryptable.
- **Audit** — newest-first ordering, exact action sequence for `limit=3`, five
  entries after one rotation, invalid/zero `limit` falling back to the default.
- **Health** — zeroed counters on a fresh kernel, then `healthy` with `kms:
  "local"`, counters and all checks `pass`.

## Useful commands

```bash
bun raiton vault doctor
bun raiton vault keys --json
bun raiton routes
```

## Next steps

- [`22-storage`](../22-storage) — store the ciphertext this module produces.
- [`28-vault-runtime`](../28-vault-runtime) — framework-level `@Encrypted()` and
  crypto-shredding.
