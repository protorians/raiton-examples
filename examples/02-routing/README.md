# 02 — Routing

**English** | [Français](./README.fr.md)

A tour of the Raiton router: URL parameters, query strings, request bodies, HTTP
verbs, status codes, static-versus-dynamic precedence, and manual routes.

- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5712`, global prefix `/api`

## Run

```bash
bun install            # from the repository root
bun run dev:routing    # from the repository root
# or
cd examples/02-routing && bun run dev
```

The server listens on **http://localhost:5712** with the `/api` prefix.

## Routes

| Method | Path | Handler | Description |
| --- | --- | --- | --- |
| `GET` | `/api/catalog` | `CatalogController.list` | Paginated list with `page`, `limit`, `category`, `inStock` |
| `GET` | `/api/catalog/:id` | `getOne` | One item or `404 ARTICLE_NOT_FOUND` |
| `GET` | `/api/catalog/search` | `search` | Substring search on title/category (`q`, `inStock`) |
| `GET` | `/api/catalog/stats` | `stats` | Aggregate counts, including `byCategory` |
| `POST` | `/api/catalog` | `create` | Append an item, `201` |
| `PUT` | `/api/catalog/:id` | `replace` | Full replacement, all fields required |
| `PATCH` | `/api/catalog/:id` | `update` | Partial update, only sent keys are written |
| `DELETE` | `/api/catalog/:id` | `remove` | `204`, no body |
| `POST` | `/api/catalog/:id/restock` | `restock` | Business transition, `409` when already in stock |
| `GET` | `/api/time` | manual route | `{now}` ISO timestamp |
| `GET` | `/api/echo/:id` | manual route | Raw `params` + `req.query` |
| `GET` | `/api/echo/:id/:section` | manual route | Two parameters, extracted in path order |

## HTTP contract

Seed data: 5 rows — `1` Clavier mécanique (périphériques, in stock),
`2` Souris ergonomique (périphériques, in stock),
`3` Écran 27 pouces (affichage, out of stock),
`4` Casque audio (audio, in stock), `5` Webcam 4K (vidéo, in stock).

### `GET /api/catalog`

| Request | `page` | `limit` | `total` | `items` |
| --- | ---: | ---: | ---: | --- |
| no query string | `1` | `10` | `5` | all 5 rows |
| `?page=2&limit=2` | `2` | `2` | `5` | ids `3`, `4` |
| `?page=3&limit=2` | `3` | `2` | `5` | id `5` |
| `?page=4&limit=2` | `4` | `2` | `5` | `[]` (page past the end) |
| `?page=0&limit=0` | `1` | `10` | `5` | defaults: `0` is falsy after `parseInt` |
| `?page=abc&limit=999` | `1` | `50` | `5` | `limit` capped at 50 |
| `?page=-2` | `1` | `10` | `5` | page floor is 1 |
| `?limit=2.9` | `1` | `2` | `5` | `parseInt` keeps the integer part |
| `?page=2&page=3` | `3` | `10` | `5` | repeated key: the last value wins |

Rules:

- `page` and `limit` are parsed defensively; a non-numeric value falls back to
  the default rather than reaching `NaN`.
- `page` has a floor of `1`; `limit` is clamped to `1..50`.
- Filters run **before** pagination, so `total` counts matching rows only.
- `category` is an exact, case-insensitive match after trimming (`AUDIO`,
  `%20audio%20` and `audio` are equivalent; `audi` matches nothing).
- `inStock` accepts the literals `true` and `false` only.

| Request | Status | Body |
| --- | ---: | --- |
| `?inStock=false` | `200` | `{page:1,limit:10,total:1,items:[Écran 27 pouces]}` |
| `?category=p%C3%A9riph%C3%A9riques&inStock=true` | `200` | `{…,total:2,items:[ids 1,2]}` |
| `?category=audi` | `200` | `{…,total:0,items:[]}` |
| `?inStock=yes` | `400` | `errorCode: "INVALID_IN_STOCK_FILTER"`, message `inStock doit valoir true ou false` |

### Item routes

| Request | Status | Body |
| --- | ---: | --- |
| `GET /api/catalog/4` | `200` | `{"id":"4","title":"Casque audio","category":"audio","inStock":true}` |
| `GET /api/catalog/999` | `404` | `errorCode: "ARTICLE_NOT_FOUND"`, message `Article introuvable : 999` |
| `GET /api/catalog/03` | `404` | IDs are strings: `03` is not `3` |
| `GET /api/catalog/1%20` | `404` | segments are **not** percent-decoded |
| `GET /api/catalog/search` | `200` | static route wins over `/:id` |

### `GET /api/catalog/search?q=…`

- `q` is trimmed and required: `q=`, `q=%20` or a missing `q` answers `400`
  `SEARCH_QUERY_REQUIRED`.
- Matching is a case-insensitive substring on both `title` and `category`.
- `inStock` is validated like in `list` (`400 INVALID_IN_STOCK_FILTER`).
- Response: `{query, inStock: boolean | null, total, items}`.

```bash
curl 'http://localhost:5712/api/catalog/search?q=%C3%A9cran'
# {"query":"écran","inStock":null,"total":1,"items":[{"id":"3",…}]}
```

### `GET /api/catalog/stats`

```json
{
  "total": 5,
  "inStock": 4,
  "outOfStock": 1,
  "byCategory": {"périphériques": 2, "affichage": 1, "audio": 1, "vidéo": 1}
}
```

### Writes

| Request | Status | Notes |
| --- | ---: | --- |
| `POST /api/catalog {"title":"Station d’accueil","category":"connectique"}` | `201` | `{"statusCode":201,"data":{"id":"6",…,"inStock":true}}` |
| `POST /api/catalog {"title":"Câble USB-C"}` | `201` | missing `category` becomes `"divers"`, next id `"7"` |
| `POST /api/catalog {"title":"  Dock  ","category":"   "}` | `201` | title/category are trimmed |
| `POST /api/catalog {"title":"   "}` or `{}` | `400` | `errorCode: "TITLE_REQUIRED"` |
| `PUT /api/catalog/1 {"title":"Clavier silencieux","category":"bureautique","inStock":false}` | `200` | full replacement, returns the item |
| `PUT /api/catalog/1 {"title":"Sans catégorie"}` | `400` | `errorCode: "INVALID_REPLACEMENT"` |
| `PUT /api/catalog/1 {…,"inStock":"true"}` | `400` | `inStock` must be a real boolean |
| `PUT /api/catalog/999 {…}` | `404` | `ARTICLE_NOT_FOUND` |
| `PATCH /api/catalog/2 {"inStock":false}` | `200` | other fields preserved |
| `PATCH /api/catalog/999 {"title":"Fantôme"}` | `404` | `ARTICLE_NOT_FOUND` |
| `DELETE /api/catalog/2` | `204` | empty body; a second call is `404` |
| `POST /api/catalog/3/restock` | `200` | `{"id":"3",…,"inStock":true}` |
| `POST /api/catalog/3/restock` (again) | `409` | `errorCode: "ALREADY_IN_STOCK"`, message `Article déjà en stock : 3` |
| `POST /api/catalog/999/restock` | `404` | `ARTICLE_NOT_FOUND` |

`PATCH` writes a key only when it is present in the body (`!== undefined`), so
an explicit `false` is applied. `PUT` is deliberately stricter: it requires
`title`, `category` and a boolean `inStock`, which makes the two verbs
semantically different instead of aliases.

### Framework errors

`POST /api/catalog/1` (only `GET` is registered on that path) answers `405`:

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "METHOD_NOT_ALLOWED",
  "statusCode": 405,
  "message": "Method not allowed",
  "allowed": ["GET"],
  "hint": "Use one of: GET.",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/routing/",
  "requestId": "…"
}
```

`allowed` lists the verbs of the **first** route matching the path (`POST
/api/catalog` exists but is not reported for `/api/catalog/1`). `DELETE
/api/catalog` and `OPTIONS /api/catalog` also answer `405` with `allowed:
["GET"]`. An unknown path answers `404` with `code: "NOT_FOUND"` and the same
envelope keys: `error`, `schemaVersion`, `code`, `statusCode`, `message`,
`docsUrl`, `hint`, `requestId`.

Errors raised with `HttpException` keep that envelope and add `errorCode` — the
stable business code (`ARTICLE_NOT_FOUND`, `TITLE_REQUIRED`, …). The framework
`code` field repeats it.

## Try it

```bash
curl 'http://localhost:5712/api/catalog?page=2&limit=2'
# {"page":2,"limit":2,"total":5,"items":[{"id":"3",…},{"id":"4",…}]}

curl http://localhost:5712/api/catalog/4
# {"id":"4","title":"Casque audio","category":"audio","inStock":true}

curl http://localhost:5712/api/catalog/stats
# {"total":5,"inStock":4,"outOfStock":1,"byCategory":{…}}

curl -X POST http://localhost:5712/api/catalog \
  -H 'content-type: application/json' \
  -d '{"title":"Station d’accueil","category":"connectique"}'
# {"statusCode":201,"data":{"id":"6",…}}

curl -X PATCH http://localhost:5712/api/catalog/2 \
  -H 'content-type: application/json' \
  -d '{"inStock":false}'

curl -i -X DELETE http://localhost:5712/api/catalog/2
# HTTP/1.1 204 No Content

curl -i -X POST http://localhost:5712/api/catalog/3/restock
# HTTP/1.1 200 OK
curl -i -X POST http://localhost:5712/api/catalog/3/restock
# HTTP/1.1 409 Conflict

curl http://localhost:5712/api/time
# {"now":"2026-…Z"}

curl 'http://localhost:5712/api/echo/42?lang=fr'
# {"id":"42","query":{"lang":"fr"}}

curl 'http://localhost:5712/api/echo/42/audio?lang=fr'
# {"id":"42","section":"audio","query":{"lang":"fr"}}

curl -i -X POST http://localhost:5712/api/catalog/1
# HTTP/1.1 405 Method Not Allowed
```

## What this example shows

- `source/main.ts` — bootstrap: builds the `Application` from
  `raiton.config.ts` (port `5712`, prefix `/api`), registers the OpenAPI plugin
  outside production and hands the app to `ThreadInterface`.
- `source/controllers/catalog.controller.ts` — one `@Controllable("/catalog")`
  controller holding an in-memory catalogue. `@Param`, `@Query` and `@Body`
  read inputs; `readStock` and `find` factor the validation and lookup rules
  shared by several handlers; `restock` shows a business transition on a
  nested route.
- `source/routes.ts` — `registerRootRoutes(app)` declares `/time` and
  `/echo/:id[/:section]` directly on the application. Manual handlers receive
  the raw context (`context.params`, `context.req.query`).
- `tests/routing.test.ts` — 24 integration tests calling `Application.handle`
  with a `MockReply`; no port is ever bound.

## Key concepts

### Static beats dynamic

`/catalog/search` and `/catalog/stats` are declared next to `/:id` and always
win: the router indexes static segments first, so `search` is never read as an
ID. Paths are case-sensitive (`/catalog/SEARCH` is a `404`).

### Raw path parameters

`@Param("id")` yields the matched segment as a string, with no numeric
conversion and no percent-decoding. That is why `/catalog/03` is not item `3`.

### Query strings are strings

Query parameters arrive decoded (`+` and `%20` become spaces) but untyped.
`page`/`limit` are parsed with `parseInt`, filters are validated explicitly, and
repeated keys keep their last value.

### Status codes without a wrapper class

Returning `{statusCode: 201, data}` or `{statusCode: 204}` is enough for the
application to apply the real HTTP status. Domain failures use
`HttpException(message, status, code)`.

### Per-application state

One controller instance is compiled per application, so the catalogue lives in
memory and survives across requests of that app. Rows are cloned from the seed
so two compiled applications never share mutable objects. Tests create a fresh
app per scenario.

## Tests

```bash
bun run test
```

The suite is granular on purpose:

- **Pagination and filters** — exact page payloads, defaults, clamping
  (`page=0`, `limit=2.9`, `limit=999`), empty page past the end, repeated keys,
  exact category matching, combined filters, invalid `inStock`.
- **URL parameters** — exact item, string IDs (`03`), raw `%20`, deeper path
  `404`.
- **Static routes** — precedence over `/:id`, decoded query, empty search,
  validation before the handler, exact stats object.
- **Writes** — `201` payloads and incremental IDs, title trimming and
  `TITLE_REQUIRED`, `PUT` replacement and `INVALID_REPLACEMENT`, `PATCH`
  preservation, `204` → `404` deletion, restock `200` / `409` / `404`.
- **Methods and envelopes** — `405` with `allowed` and `hint`, full `404`
  envelope key set, manual `/time` and `/echo` payloads.

## Useful commands

```bash
bun raiton routes         # list the compiled routes
bun raiton inspect --json # inspect artifacts and metadata
bun raiton doctor         # check the project configuration
```

## Next steps

- [`03-dependency-injection`](../03-dependency-injection) — services,
  repositories, lifetimes and lifecycle hooks.
- [`04-validation-contracts`](../04-validation-contracts) — schema-first input
  and output validation.
