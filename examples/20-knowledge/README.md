# 20 — Knowledge & RAG

**English** | [Français](./README.fr.md)

A complete RAG pipeline with **`@raiton/knowledge`**: memory connector,
ingestion, hybrid retrieval across an access-controlled corpus, citations,
classification filters and a freshness report per source.

- Module: `@raiton/knowledge` `0.0.1`
- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5744`, global prefix `/api`

## Run

```bash
bun install                  # from the repository root
bun run dev:knowledge        # from the repository root
# or
cd examples/20-knowledge && bun run dev
```

The server listens on **http://localhost:5744** with the `/api` prefix. Open
<http://localhost:5744/api/docs> in development to browse the OpenAPI page.

## Routes

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/knowledge/search` | Hybrid retrieval with citations and permissions report |
| `GET` | `/api/knowledge/documents/:id` | Read one ingested document (`?tenantId=`) |
| `GET` | `/api/knowledge/collections` | Collections, embedding model and document counts |
| `GET` | `/api/knowledge/sources` | Connected sources and their document counts |
| `GET` | `/api/knowledge/freshness` | Staleness report and reindex command per source |
| `GET` | `/api/knowledge/health` | Kernel health, adapter and capabilities |
| `GET` | `/api/docs` | OpenAPI page (non-production only) |
| `GET` | `/api/docs/json` | Raw OpenAPI document (non-production only) |

The corpus is ingested on first use by `ensureCorpus()`: source `handbook`
(kind `memory`, tenant `demo`) with two documents:

| Document | Classification | Content |
| --- | --- | --- |
| `handbook/vacation` — “Vacation policy” | `internal` | 25 days of paid vacation, manager approval |
| `handbook/security` — “Security policy” | `confidential` | multi-factor authentication, lost device reporting |

Both carry `acl: {visibility: "tenant", …}`: retrieval and reads are scoped to
tenant `demo`, principal `ada`.

## HTTP contract

### `POST /api/knowledge/search`

Defaults: query “How many paid vacation days do employees receive?”, `topK: 3`,
`threshold: 0`, `strategy: "hybrid"`.

| Request body | Status | Response | Notes |
| --- | ---: | --- | --- |
| `{"query":"How many paid vacation days do employees receive?"}` | `200` | `{"strategy":"hybrid","fallback":null,"topK":3,"threshold":0,"rerank":true,"tookMs":…,"results":[{"documentId":"…","title":"Vacation policy","content":"…","score":0.…,"vectorScore":…,"lexicalScore":…,"documentVersion":1},…],"citations":[{"sourceName":"handbook","documentTitle":"Vacation policy","uri":"https://example.com/handbook/vacation","snippet":"…"}],"permissions":{"principalId":"ada","tenantId":"demo","filtered":0,"contradictions":[],"denied":0}}` | Top result is `Vacation policy` |
| `{"query":"vacation policy","topK":1,"strategy":"lexical"}` | `200` | `{"strategy":"lexical","topK":1,"results":[{"title":"Vacation policy","lexicalScore":>0,…}]}` | `topK` honoured exactly |
| `{"query":"policy","threshold":0}` | `200` | `results` has 2 entries, every `score` is `0` | `policy` does not appear in any content: lexical scoring looks at content, not titles |
| `{"query":"policy","threshold":0.01}` | `200` | `results: []`, `citations: []` | `score > threshold` is strict; `0` is dropped |
| `{"query":"vacation","threshold":1}` | `200` | `results: []` | `threshold` is an upper bound, scores never reach `1` here |
| `{"query":"vacation","strategy":"vector"}` | `200` | `{"strategy":"vector","fallback":null,"results":[{"vectorScore":>0,…}]}` | Vector store queried directly, no lexical fallback |
| `{"query":"authentication","classification":"confidential"}` | `200` | `results: [{"title":"Security policy",…}]` | Server-side filter on the document ACL |
| `{"query":"vacation","classification":"internal"}` | `200` | `results: [{"title":"Vacation policy",…}]` | |
| `{"query":"vacation","classification":"restricted"}` | `200` | `results: []`, `citations: []` | No match is an empty answer, not an error |
| `{"query":"vacation","classification":"pii"}` | `422` | `{"code":"KNOWLEDGE_RETRIEVAL_INVALID",…}` | Levels: `public`, `internal`, `confidential`, `restricted` |
| `{"query":"vacation","topK":50}` or `{"topK":0}` | `422` | `{"code":"KNOWLEDGE_RETRIEVAL_INVALID",…}` | Bounds: `1 ≤ topK ≤ 10`, integer |
| `{"query":"vacation","threshold":1.5}` | `422` | `{"code":"KNOWLEDGE_RETRIEVAL_INVALID",…}` | Bounds: `0 ≤ threshold ≤ 1` |
| `{"query":"vacation","strategy":"semantic"}` | `422` | `{"code":"KNOWLEDGE_RETRIEVAL_INVALID",…}` | Strategies: `hybrid`, `vector`, `lexical` |
| `{"query":"   "}` | `422` | `{"code":"KNOWLEDGE_RETRIEVAL_EMPTY_QUERY",…}` | Blank query |

`permissions` is the module's own access report: `filtered` counts documents
removed by the ACL, `denied` counts refused access attempts,
`contradictions` lists conflicting evidence.

### `GET /api/knowledge/documents/:id`

| Request | Status | Response | Notes |
| --- | ---: | --- | --- |
| `/api/knowledge/documents/<id>` | `200` | `{"id":"…","externalId":"handbook/vacation","title":"Vacation policy","version":1,"status":"indexed","classification":"internal","chunkCount":>0,"sourceId":"…","collectionId":"…","content":"…25 days of paid vacation…"}` | Tenant defaults to `demo`; the principal is derived from it |
| `/api/knowledge/documents/does-not-exist` | `404` | `{"code":"KNOWLEDGE_DOCUMENT_NOT_FOUND",…}` | |
| `/api/knowledge/documents/<id>?tenantId=other` | `403` | `{"code":"KNOWLEDGE_PERMISSION_DENIED",…}` | Fails closed: tenant mismatch is a permission error, not a 404 |

### `GET /api/knowledge/collections`

| Status | Response excerpt |
| ---: | --- |
| `200` | `{"count":1,"collections":[{"id":"…","name":"…","embeddingModel":"…","embeddingVersion":"…","strategy":"hybrid","chunkSize":…,"documents":2}]}` |

### `GET /api/knowledge/sources`

| Status | Response excerpt |
| ---: | --- |
| `200` | `{"count":1,"sources":[{"id":"…","name":"handbook","kind":"memory","status":"connected","collectionId":"…","documentCount":2}]}` |

### `GET /api/knowledge/freshness`

| Status | Response excerpt |
| ---: | --- |
| `200` | `{"checkedAt":"<ISO>","ttlDays":30,"staleDocuments":0,"dueSources":0,"command":"raiton knowledge reindex","sources":[{"name":"handbook","due":false,"lagHours":…,"staleDocuments":0,"lastSyncedAt":"<ISO>","command":"raiton knowledge reindex"}]}` |

A source just synced is neither due nor stale. Documents older than
`ttlDays` (30 by default) become `staleDocuments`; a source with stale
documents becomes `due: true` and `dueSources` counts it. `command` is the
exact CLI to run.

### `GET /api/knowledge/health`

| Status | Response excerpt |
| ---: | --- |
| `200` | `{"adapter":"memory","capabilities":[…,"retrieval",…,"freshness",…],…}` |

Module errors are mapped once in the controller (`moduleError`): the module
`code` is preserved and its `status` becomes the HTTP status. Envelope:

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "KNOWLEDGE_DOCUMENT_NOT_FOUND",
  "statusCode": 404,
  "message": "…",
  "docsUrl": "…",
  "hint": "…",
  "requestId": "…"
}
```

## Try it

```bash
curl -X POST http://localhost:5744/api/knowledge/search \
  -H 'content-type: application/json' \
  -d '{"query":"How many paid vacation days do employees receive?"}'
# {"strategy":"hybrid","fallback":null,"topK":3,"threshold":0,"rerank":true,
#  "results":[{"documentId":"…","title":"Vacation policy","score":0.…,…},…],
#  "citations":[{"sourceName":"handbook","documentTitle":"Vacation policy",
#                "uri":"https://example.com/handbook/vacation","snippet":"…"},…],
#  "permissions":{"principalId":"ada","tenantId":"demo","filtered":0,
#                 "contradictions":[],"denied":0}}

# Classification is a server-side ACL filter
curl -X POST http://localhost:5744/api/knowledge/search \
  -H 'content-type: application/json' \
  -d '{"query":"authentication","classification":"confidential"}'
# {"results":[{"title":"Security policy",…}],"citations":[{"documentTitle":"Security policy",…}],…}

# Scores are compared strictly: a zero score is dropped by the smallest threshold
curl -X POST http://localhost:5744/api/knowledge/search \
  -H 'content-type: application/json' -d '{"query":"policy","threshold":0.01}'
# {"results":[],"citations":[],…}

# Unknown document
curl -i http://localhost:5744/api/knowledge/documents/does-not-exist
# HTTP/1.1 404 Not Found
# {"error":true,…,"code":"KNOWLEDGE_DOCUMENT_NOT_FOUND",…}

# Cross-tenant read fails closed
curl -i "http://localhost:5744/api/knowledge/documents/<id>?tenantId=other"
# HTTP/1.1 403 Forbidden
# {"error":true,…,"code":"KNOWLEDGE_PERMISSION_DENIED",…}

curl http://localhost:5744/api/knowledge/freshness
# {"ttlDays":30,"staleDocuments":0,"dueSources":0,
#  "command":"raiton knowledge reindex","sources":[{"name":"handbook","due":false,…}]}
```

## What this example shows

- `source/main.ts` — bootstrap: builds the `Application` from
  `raiton.config.ts` (prefix `/api`, port `5744`) and registers the OpenAPI
  plugin outside production.
- `source/controllers/knowledge.controller.ts` — the HTTP surface. It validates
  `topK`, `threshold`, `strategy` and `classification` before calling the
  kernel, maps module errors once (`moduleError`), and never scores or filters
  documents itself.
- `source/knowledge/corpus.ts` — `ensureCorpus()` registers a `MemoryConnector`
  with two ACL-tagged documents and ingests them once per kernel. The cached
  value is the ingestion **promise**, so concurrent requests wait instead of
  racing a second ingestion.
- `tests/knowledge.test.ts` — 18 integration tests through
  `Application.handle` with a fresh kernel per test. No port is opened.
- `raiton.config.ts` — `knowledge.mode: "single"`, the memory adapter and the
  retrieval defaults.
- `example.json` — catalogue metadata: title, description, features, tags,
  port and status.

## Key concepts

### The ACL is part of the document

`acl: {visibility: "tenant", classification: "internal"}` is copied onto the
ingested document. Retrieval then applies it twice: tenant scoping (principal
`ada` in `demo`) and the optional `filters.classification`. Metadata is not
decoration — it is an access-control input.

### Ranking is explainable

Each result carries `score`, `vectorScore` and `lexicalScore` (rounded to 4
decimals), so you can tell which signal produced a hit. `strategy` names what
actually ran and `fallback` records a degradation (`null` when the requested
strategy answered on its own).

### Lexical scoring reads content, not titles

A query made of words that only appear in titles scores `0`. This is why the
boundary test uses `"policy"`: with `threshold: 0` the two documents are kept
with `score: 0`; with `threshold: 0.01` both are dropped. The comparison is
strict (`score > threshold`).

### Threshold and topK are contract, not hints

`topK` is bounded to `1..10` and `threshold` to `0..1`; out-of-range values are
a `422`, never a silent clamp. An empty filtered result is a valid `200` with
empty `results` and `citations`.

### Multi-tenancy fails closed

`getDocument()` receives both `tenantId` and a principal carrying the same
tenant. A mismatched `?tenantId=other` raises `403 KNOWLEDGE_PERMISSION_DENIED`
— the existence of the record is not leaked through a `404`.

### Freshness is a report, not a cron

`freshness.due("demo")` compares `lastSyncedAt` with `ttlDays`, counts stale
documents per source and returns the exact remediation `command`
(`raiton knowledge reindex`). The example exposes it so ops can wire alerts
without inventing thresholds.

## Tests

```bash
bun run test
```

- **Retrieval** — ingestion, citations (`handbook`, URI, snippet), permissions
  report, `topK: 1` lexical scores, score-`0` versus `threshold: 0.01`
  boundary, `threshold: 1` empty answer, vector strategy without fallback.
- **Classification** — `confidential` returns only `Security policy`,
  `internal` only `Vacation policy`, `restricted` empty, `422` unknown level.
- **Retrieval validations** — `topK` `50`/`0`, blank query, `threshold: 1.5`,
  unknown strategy.
- **Documents & tenant** — exact document (external id, status, classification,
  content), `404` unknown, `403` cross-tenant.
- **Inventory** — collections with counts, sources, exact freshness report,
  health with `retrieval` and `freshness` capabilities.

## Useful commands

```bash
bun raiton knowledge doctor
bun raiton knowledge reindex
bun raiton inspect --json
```

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `results` is empty with `threshold: 0.01` | Lexical scores are `0`; the query words are not in the document contents |
| `422 KNOWLEDGE_RETRIEVAL_INVALID` | `topK` outside `1..10`, `threshold` outside `0..1`, unknown `strategy` or `classification` |
| `422 KNOWLEDGE_RETRIEVAL_EMPTY_QUERY` | The query is blank after trimming |
| `403 KNOWLEDGE_PERMISSION_DENIED` | The requested tenant/principal does not own the document (fails closed) |
| `404 KNOWLEDGE_DOCUMENT_NOT_FOUND` | The id was never ingested in this kernel |
| No results at all | The corpus was ingested into another kernel; `KnowledgeRuntime.reset()` drops it |
| `freshness` shows `due: true` | `lastSyncedAt` is older than `ttlDays`; run `raiton knowledge reindex` |

## Next steps

- [`19-i18n`](../19-i18n) — localize answers and citations.
- [`16-ai`](../16-ai) — summarize retrieved passages with the AI module.
