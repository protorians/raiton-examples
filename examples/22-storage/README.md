# 22 — Storage

**English** | [Français](./README.fr.md)

Object storage with **`@raiton/storage`**: a private bucket, validated uploads,
bounded presigned URLs, quota enforcement and a health surface.

- Framework: `raiton` `6.21.2-beta.46`
- Bolt: `@raiton/storage` `0.1.0-beta.1`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5746`, global prefix `/api`

## Run

```bash
bun install            # from the repository root
RAITON_STORAGE_PRESIGN_SECRET=development-signing-secret-0123456789 bun run dev:storage
# http://localhost:5746/api/storage/health
```

The memory provider keeps bytes in process memory: nothing is written to disk.
`RAITON_STORAGE_PRESIGN_SECRET` (16+ characters) signs the presigned tokens.

## Routes

| Method | Path | Handler | Description |
| --- | --- | --- | --- |
| `POST` | `/api/storage/upload` | `StorageController.upload` | Store a text object in the private `assets` bucket |
| `GET` | `/api/storage/objects` | `objects` | List objects (deleted ones included) |
| `GET` | `/api/storage/objects/:id` | `object` | Read one object and, for text types, its content |
| `DELETE` | `/api/storage/objects/:id` | `remove` | Delete an object (idempotent) |
| `POST` | `/api/storage/presign` | `presign` | Issue a bounded `put`/`get` token and URL |
| `POST` | `/api/storage/presign/verify` | `verifyPresign` | Verify a token without consuming it |
| `POST` | `/api/storage/quotas` | `declareQuota` | Declare an enforced bucket quota |
| `GET` | `/api/storage/quotas` | `quotas` | List quotas and current usage |
| `GET` | `/api/storage/health` | `health` | Kernel health, counts and checks |

All routes declare the `assets` bucket once per kernel (`ensureBucket`), which
avoids a `STORAGE_BUCKET_EXISTS` conflict on repeated calls.

## HTTP contract

### `POST /api/storage/upload`

Body: `{key?, content?, contentType?}` — defaults `notes/<uuid>.txt`,
`"hello storage"`, `text/plain`.

Success (`200`):

```json
{
  "id": "39e9f86a-…",
  "bucket": "assets",
  "key": "docs/exact.txt",
  "size": 5,
  "status": "available",
  "hash": "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
  "contentType": "text/plain"
}
```

`hash` is the SHA-256 of the payload in lowercase hex
(`sha256("hello") = 2cf24dba…b9824`).

| Scenario | Status | Result |
| --- | ---: | --- |
| valid text object | `200` | `status: "available"`, hash of the bytes |
| empty body | `200` | key `notes/<uuid>.txt`, content `hello storage` |
| key `docs/../secret.txt` | `422` | `errorCode: "STORAGE_OBJECT_KEY_INVALID"`, nothing stored |
| `contentType: "image/png"` on a text payload | `422` | `errorCode: "STORAGE_CONTENT_TYPE_MISMATCH"`, nothing stored |
| quota exceeded | `429` | `errorCode: "STORAGE_QUOTA_EXCEEDED"` |

Uploads are **append-only**: reusing a key creates a second object with its own
id, so the listing contains two rows with the same key (`size`, `hash` and `id`
may differ). The key is not an upsert key.

### `GET /api/storage/objects/:id`

```json
{
  "id": "39e9f86a-…",
  "bucket": "assets",
  "key": "docs/readme.txt",
  "contentType": "text/plain",
  "size": 12,
  "status": "available",
  "hash": "…",
  "content": "hello raiton"
}
```

| Request | Status | Body |
| --- | ---: | --- |
| existing text object | `200` | `content` decoded as UTF-8 |
| `contentType: "application/octet-stream"` | `200` | `content: null` (only `text/plain`, `application/json`, `text/markdown` are decoded) |
| unknown id | `404` | `errorCode: "STORAGE_OBJECT_NOT_FOUND"` |
| deleted object | `404` | `errorCode: "STORAGE_OBJECT_NOT_FOUND"` |

The read goes through `uploads.getObject({download: true})`, which re-checks
tenant, status and quotas before serving bytes.

### `DELETE /api/storage/objects/:id`

```json
{"deleted": true, "key": "docs/obsolete.txt", "status": "deleted", "references": 0, "variants": 0}
```

- The call is **idempotent**: a second delete answers `200` with the same body.
- After deletion, `GET /objects/:id` answers `404 STORAGE_OBJECT_NOT_FOUND`.
- The object remains in `GET /objects` with `status: "deleted"` — the listing
  has no status filter, so the trace is preserved.
- An unknown id answers `404 STORAGE_OBJECT_NOT_FOUND`.

### `POST /api/storage/presign`

Body: `{key?, operation?, maxSize?, ttlSeconds?}` — defaults `upload.txt`,
`put`, `1024`, `300`.

```json
{
  "id": "6041cd22-…",
  "url": "https://storage.raiton.local/assets/docs/u.txt?token=…&operation=put",
  "token": "eyJ2ZXJzaW9uIjoxLCJvcGVyYXRpb24iOiJwdXQi….iVhLKy5_2QM45Xen…",
  "key": "docs/u.txt",
  "operation": "put",
  "expiresAt": "2026-01-01T12:05:00.000Z",
  "maxSize": 512
}
```

| Scenario | Status | Notes |
| --- | ---: | --- |
| `{"key":"docs/upload.txt"}` | `200` | `operation: "put"`, `maxSize: 1024`, `expiresAt` = now + 300 s |
| `{"operation":"get","maxSize":2048,"ttlSeconds":60}` | `200` | `maxSize: null` — a `get` token carries no size bound |
| `maxSize: 200000000` | `413` | `errorCode: "STORAGE_PRESIGN_LIMIT_EXCEEDED"` (cap 100 MiB) |
| `ttlSeconds: 0` or `999999` | `500` | `errorCode: "STORAGE_CONFIG_INVALID"` (allowed `1..86400`) |
| `key: "../escape.txt"` | `422` | `errorCode: "STORAGE_OBJECT_KEY_INVALID"` |

The token is `<base64url payload>.<HMAC-SHA256>` and embeds version, operation,
bucket, key, tenant, content type, size bound, expiry and a nonce.

### `POST /api/storage/presign/verify`

Body: `{token?, operation?, size?, contentType?}`.

```json
{
  "bucket": "assets",
  "key": "docs/u.txt",
  "operation": "put",
  "maxSize": 512,
  "contentType": "text/plain",
  "expiresAt": "2026-01-01T12:05:00.000Z"
}
```

| Scenario | Status | `errorCode` |
| --- | ---: | --- |
| valid `put` token, no extra constraint | `200` | — |
| replay of the same token | `200` | — (verification is read-only) |
| `operation: "get"` against a `put` token | `403` | `STORAGE_PRESIGN_SCOPE_DENIED` |
| `contentType: "application/json"` against a `text/plain` token | `403` | `STORAGE_PRESIGN_SCOPE_DENIED` |
| `size` equal to `maxSize` | `200` | — (boundary is inclusive) |
| `size` greater than `maxSize` | `413` | `STORAGE_PRESIGN_LIMIT_EXCEEDED` |
| tampered signature or missing token | `401` | `STORAGE_PRESIGN_INVALID` |
| token whose `expiresAt` is reached | `410` | `STORAGE_PRESIGN_EXPIRED` |

Expiry is evaluated as `expiresAt <= now`: a token is already expired **at** its
deadline, not one millisecond later.

### Quotas

`POST /api/storage/quotas` body `{maxBytes?, maxObjects?}` — at least one
dimension must be positive.

| Request | Status | Effect |
| --- | ---: | --- |
| `{"maxObjects":1}` | `200` | second upload refused `429 STORAGE_QUOTA_EXCEEDED` |
| `{"maxBytes":4,"maxObjects":0}` | `200` | a 4-byte object fits, 5 bytes are refused (`maxObjects: 0` = unlimited objects) |
| `{"maxBytes":0,"maxObjects":0}` | `422` | `errorCode: "STORAGE_QUOTA_INVALID"` |

`GET /api/storage/quotas`:

```json
{
  "count": 1,
  "usage": {"bytes": 4, "objects": 1, "bandwidthBytes": 0},
  "quotas": [{"id": "…", "scope": "bucket", "maxBytes": 4, "maxObjects": 0, "enforce": true}]
}
```

The quota check runs **before** the object is written, so a refused upload leaves
`usage` unchanged.

### `GET /api/storage/health`

```json
{
  "status": "healthy",
  "mode": "single",
  "adapter": "memory",
  "capabilities": ["foundation", "providers", "presigned", "multipart", "images", "quotas", "antivirus", "lifecycle"],
  "counts": {"buckets": 0, "objects": 0, "variants": 0, "uploads": 0, "multipart": 0, "quotas": 0, "scans": 0, "lifecycleRules": 0},
  "checks": [{"name": "adapter", "status": "pass"}, "…"]
}
```

`status` is `healthy` when every check passes, `degraded` when one only warns and
`unhealthy` when one fails. `health` only observes: it declares no bucket, so
`counts.buckets` and `counts.objects` are `0` on a fresh kernel.

### Error codes surfaced by this example

| Code | Status | Trigger |
| --- | ---: | --- |
| `STORAGE_CONFIG_INVALID` | 500 | presign TTL outside `1..86400` |
| `STORAGE_PRESIGN_INVALID` | 401 | malformed, tampered or missing token |
| `STORAGE_PRESIGN_EXPIRED` | 410 | token past (or at) its deadline |
| `STORAGE_PRESIGN_SCOPE_DENIED` | 403 | operation or content type outside the token |
| `STORAGE_PRESIGN_LIMIT_EXCEEDED` | 413 | size bound exceeded (issue or verify) |
| `STORAGE_OBJECT_NOT_FOUND` | 404 | unknown or deleted object id |
| `STORAGE_OBJECT_KEY_INVALID` | 422 | empty key, or a `.`/`..`/empty path segment |
| `STORAGE_CONTENT_TYPE_MISMATCH` | 422 | declared MIME type contradicts the payload |
| `STORAGE_QUOTA_INVALID` | 422 | quota without any positive dimension |
| `STORAGE_QUOTA_EXCEEDED` | 429 | bytes or objects dimension exceeded |

Errors keep the Raiton envelope: `error`, `schemaVersion`, `errorCode`, `code`,
`statusCode`, `message`, `docsUrl`, `hint`, `requestId`.

## Files

| File | Role |
| --- | --- |
| `source/main.ts` | Builds the `Application` from `raiton.config.ts` (port `5746`, prefix `/api`), registers the OpenAPI plugin outside production and hands the app to `ThreadInterface`. `StoragePlugin` is discovered through `raiton.artifacts`. |
| `source/controllers/storage.controller.ts` | All nine routes. Validates inputs with defaults, maps module errors onto `HttpException(message, status, code)`, decodes text content only for `text/plain`, `application/json`, `text/markdown`, and keeps the presign token opaque. |
| `source/storage/bucket.ts` | `ensureBucket(kernel)` declares `assets` (private, tenant `demo`) once per kernel with a `WeakSet` guard; a second declaration would raise `STORAGE_BUCKET_EXISTS`. |
| `tests/storage.test.ts` | 28 integration tests through `Application.handle` + `MockReply`, with a controllable clock (`2026-01-01T12:00:00Z`) so presign expiry is tested at the boundary. Fresh kernel and app per test; no port is bound. |
| `.env.example` | Documents `RAITON_STORAGE_PRESIGN_SECRET` for local runs. |
| `example.json` | Catalogue metadata: title, description, API names, tags, port, status. |
| `raiton.config.ts` | Project configuration (port, prefix) read by `main.ts`. |
| `README.md` / `README.fr.md` | This contract, mirrored in French. |

## What it shows

- `finalizeUpload()` enforces size, MIME policy, SHA-256 hash and quotas before
  the object becomes `available`.
- Deletion is destructive for the bytes but keeps the metadata row and audit
  trail; reads are re-checked against tenant and status.
- `presigned.issue()` bounds operation, content type, size and TTL, and
  `presigned.verify()` re-checks all of them without consuming the token.
- Quotas are enforced on write only, with an inclusive boundary on each
  dimension.

## Tests

```bash
bun run test
```

The suite is granular on purpose:

- **Upload** — exact payload and SHA-256, default key/content, traversal key
  rejected with nothing stored, MIME mismatch rejected, duplicate key producing
  two objects.
- **Read** — exact object payload including decoded content, `content: null` for
  binary types, `404` for unknown and deleted ids.
- **Delete** — exact payload, read refused afterwards, idempotent second delete,
  deleted trace kept in the listing, `404` for unknown id.
- **Presign** — exact URL/token/expiry payloads, `get` without size bound,
  `maxSize` cap `413`, TTL bounds `500`, traversal key `422`.
- **Verify** — exact verified payload, read-only replay, wrong operation `403`,
  wrong content type `403`, inclusive size bound, tampered/missing token `401`,
  expiry at the exact deadline `410`.
- **Quotas** — objects dimension, bytes dimension at the exact boundary, invalid
  quota `422`, usage counters.
- **Health** — adapter, capabilities, counts and all checks `pass`.

## Useful commands

```bash
bun raiton storage doctor
bun raiton storage bucket list --json
bun raiton routes
```

## Next steps

- [`24-vault-module`](../24-vault-module) — envelope encryption for the
  classification and secrets storage depends on.
- [`21-notify`](../21-notify) — notify a user once an upload completes.
