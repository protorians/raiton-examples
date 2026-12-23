# 28 — Vault runtime (framework)

**English** | [Français](./README.fr.md)

The framework cryptographic vault, without the `@raiton/vault` module: named
keys with versions, AES-256-GCM envelope encryption, AAD, `@Encrypted()` fields,
HMAC-SHA256 signatures, rotation, revocation, crypto-shredding and the HTTP
translation of every `VaultError` code.

For the `@raiton/vault` module (secret storage, HTTP management, policies), see
[`24-vault-module`](../24-vault-module).

- Framework: `raiton` `6.23.2-beta.51`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5728`, global prefix `/api`
- Provider: `local` (in-memory key provider, development and tests only)

## Run

```bash
cp .env.example .env
bun install                # from the repository root
bun run dev:vault-runtime  # from the repository root
# or
cd examples/28-vault-runtime && bun run dev
```

`RAITON_VAULT_MASTER_KEY` must contain at least 32 characters; it is stretched
with SHA-256 and wraps the key material at rest. Below 32 characters the local
provider falls back to a random process-local key (keys are lost on restart).
In production, register a KMS/HSM provider with `VaultRuntime.registerProvider()`
and keep `vault.provider` off `local`.

## Routes

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/vault/health` | Provider name, key count and `ok` / `degraded` / `down` |
| `GET` | `/api/vault/keys` | Metadata of every key version (no key material) |
| `POST` | `/api/vault/keys/rotate` | Creates the next version of a key |
| `POST` | `/api/vault/seal` | Encrypts text with an optional AAD |
| `POST` | `/api/vault/open` | Decrypts an envelope |
| `POST` | `/api/vault/sign` | Signs a payload with HMAC-SHA256 |
| `POST` | `/api/vault/verify` | Verifies a signature in constant time |
| `POST` | `/api/vault/accounts/seal` | Encrypts the `@Encrypted()` field of an account |
| `POST` | `/api/vault/accounts/open` | Decrypts the `@Encrypted()` field of an account |
| `GET` | `/api/docs` | OpenAPI page (non-production only) |
| `GET` | `/api/docs/json` | Raw OpenAPI document (non-production only) |

## HTTP contract

| Request | Status | Body / code | Notes |
| --- | ---: | --- | --- |
| `GET /api/vault/health` | `200` | `{"status":"degraded","provider":"local","keys":0,"message":"No key has been created yet"}` | No key yet: `degraded` |
| `GET /api/vault/health` after first seal | `200` | `{"status":"ok","provider":"local","keys":1}` | `message` disappears once a key exists |
| `GET /api/vault/keys` before any seal | `200` | `{"keys":[]}` | Key creation is lazy, on first `encrypt()` |
| `POST /api/vault/seal` `{"plaintext":"secret http","aad":"request:1"}` | `200` | `{"envelope":{…,"v":1,"keyId":"example","keyVersion":1,"aad":"request:1"}}` | `iv` 12 bytes, `tag` 16 bytes, base64 |
| `POST /api/vault/seal` `{"plaintext":""}` | `200` | envelope with `ciphertext: ""` | Empty string is a valid plaintext and round-trips |
| `POST /api/vault/seal` `{"plaintext":42}` | `400` | `VALIDATION_ERROR` | `plaintext doit être une chaîne` |
| `POST /api/vault/open` `{"envelope":{…}}` | `200` | `{"plaintext":"secret http"}` | AAD is re-read from the envelope |
| `POST /api/vault/open` `{}` | `400` | `VALIDATION_ERROR` | `envelope est requis` |
| `POST /api/vault/open` `{"envelope":{"v":2,…}}` | `400` | `VAULT_INVALID_ENVELOPE` | Only `v: 1` + `aes-256-gcm` are accepted |
| `POST /api/vault/open` wrong `aad` | `422` | `VAULT_DECRYPT_FAILED` | Explicit AAD overrides the envelope's |
| `POST /api/vault/open` unknown `keyId` / `keyVersion` | `404` | `VAULT_KEY_NOT_FOUND` | `Key "<id>" version <n> was not found` |
| `POST /api/vault/open` after `shred()` | `410` | `VAULT_KEY_DESTROYED` | Crypto-shredding is terminal |
| `POST /api/vault/sign` `{"payload":"contrat"}` | `200` | `{"signature":"<base64url>"}` | Deterministic for the current key version |
| `POST /api/vault/verify` matching pair | `200` | `{"valid":true}` | Comparison is length-checked + `timingSafeEqual` |
| `POST /api/vault/verify` mismatched / empty signature | `200` | `{"valid":false}` | A rejected signature is not an error |
| `POST /api/vault/accounts/seal` `{"id","email","secret"}` | `200` | `{"account":{"id","email","secret":{…envelope…}}}` | Only the decorated field changes |
| `POST /api/vault/accounts/open` sealed account | `200` | `{"account":{"id","email","secret":"CVV-123"}}` | Rebuilds `Account` to restore metadata |
| `POST /api/vault/keys/rotate` `{"keyId":"example"}` | `200` | `{"key":{"id":"example","version":2,"status":"active"}}` | Previous version becomes `retired` |
| `POST /api/vault/keys/rotate` `{}` | `400` | `VALIDATION_ERROR` | `keyId est requis` |
| `POST /api/vault/keys/rotate` unknown key | `404` | `VAULT_KEY_NOT_FOUND` | `Key "other" does not exist` |
| `GET /api/vault/keys` after a rotation | `200` | versions `[1,"retired"],[2,"active"]` | Sorted by id then version |
| `POST /api/vault/keys` | `405` | `METHOD_NOT_ALLOWED`, `allowed:["GET"]` | Metadata is read-only |

A sealed envelope looks like this (non-deterministic fields elided):

```json
{
  "envelope": {
    "v": 1,
    "keyId": "example",
    "keyVersion": 1,
    "algorithm": "aes-256-gcm",
    "iv": "<12 bytes, base64>",
    "tag": "<16 bytes, base64>",
    "ciphertext": "<base64>",
    "aad": "request:1",
    "createdAt": "2026-…"
  }
}
```

The key id comes from `vault.defaultKeyId` in `raiton.config.ts` (`example`
here). The test harness has no default key id, so its envelopes carry `default`
instead; both names denote the same lazily created version 1.

### Error codes

| Code | Status | Raised by | Meaning |
| --- | ---: | --- | --- |
| `VALIDATION_ERROR` | `400` | `VaultController` guards | Missing `envelope`/`keyId`, non-string `plaintext`/`aad` |
| `VAULT_INVALID_ENVELOPE` | `400` | `Vault.decrypt()` | `v !== 1`, wrong algorithm, or `null` envelope |
| `VAULT_KEY_NOT_FOUND` | `404` | `Vault.resolveKey()` / `Vault.decrypt()` / `rotate()` | Unknown key id, unknown version, rotation of a missing key |
| `VAULT_KEY_REVOKED` | `410` | `LocalKeyProvider.getKey()` | Key version revoked |
| `VAULT_KEY_DESTROYED` | `410` | `LocalKeyProvider.getKey()` / `unwrap()` | Key material destroyed (crypto-shredding) |
| `VAULT_KEY_USAGE_MISMATCH` | `422` | `Vault.decrypt()` | Key is not an AES-GCM key |
| `VAULT_INVALID_KEY_MATERIAL` | `422` | `LocalKeyProvider` | Invalid key material for the requested operation |
| `VAULT_DECRYPT_FAILED` | `422` | `Vault.decrypt()` | AAD mismatch or tampered ciphertext/tag |
| `VAULT_DISABLED` | `503` | Registered but disabled provider | The vault is not configured in this process |
| `METHOD_NOT_ALLOWED` | `405` | Router | Wrong verb; `allowed` lists the supported ones |

The mapping lives in `VAULT_ERROR_STATUS` at the top of the controller, so the
cryptographic contracts stay transport-agnostic:

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "VAULT_DECRYPT_FAILED",
  "errorCode": "VAULT_DECRYPT_FAILED",
  "statusCode": 422,
  "message": "Unable to decrypt the envelope",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/vault/",
  "requestId": "…"
}
```

## Try it

```bash
curl http://localhost:5728/api/vault/health
# {"status":"degraded","provider":"local","keys":0,"message":"No key has been created yet"}

curl -X POST http://localhost:5728/api/vault/seal \
  -H 'content-type: application/json' \
  -d '{"plaintext":"IBAN FR76 0000","aad":"user:42"}'
# {"envelope":{"v":1,"keyId":"example","keyVersion":1,"algorithm":"aes-256-gcm",
#   "iv":"…","tag":"…","ciphertext":"…","aad":"user:42","createdAt":"2026-…"}}

# AAD travels inside the envelope; passing it again is optional
curl -X POST http://localhost:5728/api/vault/open \
  -H 'content-type: application/json' \
  -d '{"envelope":{ …previous envelope… }}'
# {"plaintext":"IBAN FR76 0000"}

# Wrong AAD: the tag no longer matches
curl -i -X POST http://localhost:5728/api/vault/open \
  -H 'content-type: application/json' \
  -d '{"envelope":{ …previous envelope… },"aad":"user:43"}'
# HTTP/1.1 422 Unprocessable Entity
# {"error":true,…,"code":"VAULT_DECRYPT_FAILED","statusCode":422,…}

curl -X POST http://localhost:5728/api/vault/sign \
  -H 'content-type: application/json' -d '{"payload":"contrat"}'
# {"signature":"7b1f…"}

curl -X POST http://localhost:5728/api/vault/keys/rotate \
  -H 'content-type: application/json' -d '{"keyId":"example"}'
# {"key":{"id":"example","version":2,"algorithm":"aes-256-gcm",
#   "status":"active","createdAt":"2026-…"}}

curl http://localhost:5728/api/vault/keys
# {"keys":[{"id":"example","version":1,…,"status":"retired","rotatedAt":"2026-…"},
#          {"id":"example","version":2,…,"status":"active"}]}
```

## What this example shows

- `raiton.config.ts` — `vault.enabled: true`, `provider: "local"`,
  `masterKeyEnv: "RAITON_VAULT_MASTER_KEY"`, `defaultKeyId: "example"`,
  `keyPrefix: "example"`, artifacts include `controller`, `service`, `entity`.
- `source/main.ts` — builds the `Application`, registers `openApiPlugin()` in
  development. `VaultRuntime.configureFromProject()` runs when the thread sees
  `vault.enabled`.
- `source/vault/account.entity.ts` — `Account` DTO with `@Encrypted() secret`;
  the decorator is metadata-only, so the in-memory object stays readable.
- `source/vault/secrets.service.ts` — `SecretsService` facade over
  `VaultRuntime.get()`: `seal`, `open`, `sign`, `verify`, `keys`, `rotate`,
  `sealAccount` / `openAccount` using `encryptEntity()` / `decryptEntity()`,
  `health`.
- `source/controllers/vault.controller.ts` — HTTP surface, input guards,
  `VAULT_ERROR_STATUS` mapping (`400/404/410/422/503`) and the error helper
  `failWith()`.
- `tests/vault.test.ts` — 16 integration tests: `createVaultHarness()` per test,
  `VaultRuntime.use()` / `reset()`, `Application.handle` + `MockReply`, no port.
- `example.json` — catalogue metadata (title, features, tags, port).
- `.env.example` — master key sample (32+ characters) and `PORT`.

## Key concepts

### Envelope encryption

`vault.encrypt(text, {aad})` returns a versioned envelope: `v` (format), `keyId`,
`keyVersion`, `algorithm`, `iv` (12 random bytes), `tag` (GCM auth tag) and
`ciphertext`, all base64. Nothing is deterministic except when you pass the same
key and IV, which the API never does: two encryptions of the same plaintext
produce different `iv` and `ciphertext`.

### AAD is authenticated, not encrypted

`aad` is bound to the ciphertext through the GCM tag and copied into the
envelope. `decrypt()` uses `options.aad ?? envelope.aad`, so a client can omit
the AAD when the envelope travels intact, but any explicit mismatch produces
`VAULT_DECRYPT_FAILED`. A tampered `ciphertext`, `tag` or `iv` produces the same
code.

### Lazy key creation

The first `encrypt()` on an empty provider creates version 1 of the default key
— `example` under the project config, `default` in the test harness. `keys()` is
empty until then, and `health()` reports `degraded` with
`"No key has been created yet"`; any active key flips it to `ok`.

### Rotation semantics

`rotate("example")` marks version 1 `retired` (with `rotatedAt`) and creates
version 2 `active`. Consequences asserted by the suite:

- envelopes sealed with version 1 still decrypt (the version travels with the
  envelope);
- new `encrypt()` calls use version 2;
- `listKeys()` returns both versions sorted by id then version;
- signatures are keyed per version, so a signature produced **before** rotation
  no longer verifies after it;
- rotating an unknown key raises `VAULT_KEY_NOT_FOUND` (`404` over HTTP).

### Crypto-shredding

`shred(keyId)` revokes every version of the key and destroys the wrapped key
material. Decryption then fails with `VAULT_KEY_DESTROYED` (`410`). `shred()` is
idempotent (`true` on repeat), returns `false` for an unknown key, and leaves
`health()` at `degraded` because no active version remains. A subsequent
`encrypt()` creates the next version, but the shredded envelopes stay unreadable
forever — this is the GDPR erasure primitive. `shred()` has no HTTP route on
purpose: erasure belongs to an administrative surface, not to this example's
public controller.

### `@Encrypted()` at the persistence boundary

`encryptEntity()` encrypts every decorated property and returns a shallow copy
that remembers the field metadata; `decryptEntity()` reverses it. `Account` is
therefore readable in memory and encrypted only when crossing storage.
`encryptFields()` / `decryptFields()` do the same for an explicit field list on
a plain object, skipping `null` and `undefined` values. `openAccount()` rebuilds
an `Account` instance because a JSON object loses the class metadata.

### Signatures

`sign()` is HMAC-SHA256 with the current key material, encoded as base64url, and
is deterministic for a given key version. `verify()` recomputes the expected
signature and compares byte-by-byte with `timingSafeEqual` after a length check,
so an empty or truncated signature simply returns `false` instead of throwing.

## Tests

```bash
bun run test
bun x tsc -p tsconfig.json --noEmit
```

16 tests, 103 assertions, one fresh harness per test:

- **Envelope and AAD** — exact envelope shape (`v`, `keyId`, `keyVersion`,
  `algorithm`, base64 lengths, ISO `createdAt`), plaintext absent from the
  serialized envelope, AAD replay from the envelope, mismatched AAD, empty
  string, unicode, unique IV/ciphertext, `VAULT_INVALID_ENVELOPE`,
  `VAULT_KEY_NOT_FOUND` (id and version), tampered ciphertext.
- **Signature, rotation, erasure** — deterministic HMAC, base64url shape, empty
  payload, empty/truncated signature, `retired`/`active` ordering after rotation,
  old envelopes still decryptable, signatures invalidated by rotation,
  `rotate()` on a missing key, `shred()` idempotence, `degraded` health, new
  version after shred.
- **Encrypted fields** — `@Encrypted()` round-trip with untouched `id`/`email`,
  `encryptFields()`/`decryptFields()` on a plain object with a `null` field.
- **Application facade** — `seal`/`open` with AAD, `keys()`, `rotate()`.
- **HTTP** — happy path (seal, open with and without AAD, sign, verify true and
  false, account seal/open, health), error mapping `400/404/410/422`, `keys`
  listing, rotation, missing `keyId`, unknown key, `405` with `allowed`.

## Useful commands

```bash
bun test
bun x tsc -p tsconfig.json --noEmit
bun raiton vault doctor --json
bun raiton vault keys --json
bun raiton routes
```

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Envelopes undecryptable after restart | No `.env`, or `RAITON_VAULT_MASTER_KEY` shorter than 32 characters (random process key) |
| `422 VAULT_DECRYPT_FAILED` on an untouched envelope | An explicit `aad` differs from the one used at seal time |
| `400 VAULT_INVALID_ENVELOPE` | The envelope was edited (`v`, `algorithm`) or is not an object |
| `404 VAULT_KEY_NOT_FOUND` | `keyId`/`keyVersion` unknown, or `rotate()` on a key that was never created |
| `410 VAULT_KEY_DESTROYED` | `shred()` ran; the material is gone by design |
| `health` stuck on `degraded` | No active key: seal something, or rotate after a shred |
| Signature stops verifying | The key was rotated; HMAC is bound to the key version |
| Account metadata error on decrypt | A raw JSON object was passed instead of a rebuilt `Account` |

## Next steps

- [`24-vault-module`](../24-vault-module) — the `@raiton/vault` module on top of
  this runtime (secret entities, management routes, policies).
- [`18-compliance`](../18-compliance) — audit and retention around encryption.
- [`27-agent-runtime`](../27-agent-runtime) — the sibling framework runtime.
