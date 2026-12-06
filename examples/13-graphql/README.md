# 13 — GraphQL

**English** | [Français](./README.fr.md)

A standalone GraphQL API: titled TypeBox contracts, queries, mutations, argument
validation, SDL generation and an HTTP endpoint. The REST router is untouched.

- Framework: `raiton` `6.21.2-beta.46`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5723`, global prefix `/api`
- Endpoint: `POST /api/graphql`
- GraphiQL: `GET /api/graphql` when `graphiql` is enabled
- Introspection: `auto` (on in development)

```bash
bun install            # from the repository root
bun run dev:graphql    # from the repository root
# or
cd examples/13-graphql && bun run dev
```

## Schema

`source/library/library.contract.ts` declares titled TypeBox schemas — the title
becomes the GraphQL type name and the same schema validates runtime input:

| Type | Fields |
| --- | --- |
| `Book` | `id: ID!`, `title: String!`, `year: Int!`, `authorId: ID!` |
| `Author` | `id: ID!`, `name: String!`, `country: String!` |
| `CreateBookInput` | `title: String!` (1–120), `year: Int!` (`>= 0`), `authorId: ID!` (uuid) |
| `UpdateBookInput` | `title`, `year`, `authorId` — all optional |

`source/library/library.resolver.ts` declares every operation:

| Operation | Kind | Arguments | Result |
| --- | --- | --- | --- |
| `books(search?, limit = 10)` | query | `search: String`, `limit: Int` (1–50, default 10) | `[Book]!` |
| `book(id)` | query | `id: ID!` (uuid) | `Book` (`null` if unknown) |
| `author(id)` | query | `id: ID!` (uuid) | `Author` (`null` if unknown) |
| `booksByAuthor(authorId, limit = 10)` | query | `authorId: ID!`, `limit: Int` (1–50) | `[Book]!` (`[]` if unknown author) |
| `createBook(input)` | mutation | `input: CreateBookInput!` | `Book!` |
| `updateBook(id, input)` | mutation | `id: ID!`, `input: UpdateBookInput!` | `Book!` |
| `deleteBook(id)` | mutation | `id: ID!` | `Book!` (last representation) |

Generated SDL (excerpt, printed by `harness.sdl()`):

```graphql
type Query {
  author(id: ID!): Author!
  book(id: ID!): Book!
  books(limit: Int = 10, search: String): [Book]!
  booksByAuthor(limit: Int = 10, authorId: ID!): [Book]!
}

type Mutation {
  createBook(input: CreateBookInput!): Book!
  deleteBook(id: ID!): Book!
  updateBook(input: UpdateBookInput!, id: ID!): Book!
}
```

## Business rules

- `books()` trims and lowercases `search`, matches the title, sorts with
  `localeCompare` and clamps `limit` to `[1, 50]` (default 10).
- `booksByAuthor()` treats an unknown author as an empty relation, not an error.
- `createBook` and `updateBook` require an existing author (`AUTHOR_NOT_FOUND`)
  and a unique title, compared case-insensitively after trimming
  (`BOOK_ALREADY_EXISTS`). An update may keep its own title.
- An empty `UpdateBookInput` is a valid no-op patch.
- `updateBook` and `deleteBook` on an unknown id return `BOOK_NOT_FOUND`.

## Error contract

GraphQL field errors are returned **with HTTP 200**: the status details live in
`extensions`. Request-level failures (malformed document, missing body) use a
4xx HTTP status.

| `extensions.code` | `extensions.statusCode` | HTTP status | Cause |
| --- | --- | --- | --- |
| `VALIDATION_ERROR` | `400` | `200` | Argument or input violates its TypeBox schema |
| `BOOK_NOT_FOUND` | `404` | `200` | Unknown book id in `updateBook` / `deleteBook` |
| `AUTHOR_NOT_FOUND` | `404` | `200` | Unknown `authorId` in `createBook` / `updateBook` |
| `BOOK_ALREADY_EXISTS` | `409` | `200` | Title already used by another book |
| `GRAPHQL_VALIDATION_ERROR` | `400` | `400` / `200` | Parse/selection error, several operations without `operationName`, missing body, invalid variables JSON |
| `GRAPHQL_OPERATION_NOT_FOUND` | `400` | `200` | `operationName` not present in the document |
| `GRAPHQL_MUTATION_VIA_GET` | `405` | `405` | Mutation sent with `GET` |
| `GRAPHQL_INTROSPECTION_DISABLED` | `400` | `200` | `__schema` / `__type` while `introspection` is off |

A validation error carries the field path and the schema issues:

```json
{
  "data": {"books": null},
  "errors": [{
    "message": "Invalid argument \"limit\"",
    "path": ["books", "limit"],
    "extensions": {
      "code": "VALIDATION_ERROR",
      "statusCode": 400,
      "details": [{"path": "", "code": "invalid_number", "expected": "integer (>= 1, <= 50)", "received": "0", "message": "Expected integer to be greater or equal to 1"}]
    }
  }]
}
```

A failing field does not abort the document: sibling fields still resolve.

```json
{
  "data": {"failing": null, "removed": {"id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"}},
  "errors": [{"message": "Livre introuvable : …", "path": ["failing"], "extensions": {"code": "BOOK_NOT_FOUND", "statusCode": 404}}]
}
```

## HTTP contract

| Method | Path | Body | Statuses | Notes |
| --- | --- | --- | --- | --- |
| `POST` | `/api/graphql` | `{query, variables?, operationName?}` | `200`, `400` | Missing body → `400 A GraphQL request body is required` |
| `GET` | `/api/graphql?query=…&variables=…` | — | `200`, `400`, `405` | Query-only; GraphiQL HTML when `query` is absent and `graphiql` is on |
| `GET` | `/api/graphql` | — | `200` | GraphiQL page (`graphiql: true`) |

- Several operations in one document require `operationName`
  (`operationName is required when the document contains several operations`).
- Invalid `variables` JSON on `GET` → `400 Invalid variables JSON`.
- A non-object POST body is treated as a query-less document →
  `400 A GraphQL query is required`.

```bash
curl -s http://localhost:5723/api/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"{ books(limit: 2) { id title year } }"}'

curl -s http://localhost:5723/api/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"query($id: ID!){ book(id: $id){ title authorId } }","variables":{"id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}}'

curl -s http://localhost:5723/api/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"mutation { updateBook(id: \"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\", input: {year: 1966}) { title year } }"}'
```

## What this example shows

| File | Role |
| --- | --- |
| `source/library/library.contract.ts` | Titled TypeBox schemas `Book`, `Author`, `CreateBookInput`, `UpdateBookInput` and their inferred types |
| `source/library/library.service.ts` | `LibraryService` (singleton): `list`, `getBook`, `getAuthor`, `hasAuthor`, `findByTitle`, `listByAuthor`, `create`, `update`, `remove`, `reset`; typed `LibraryError` and seeded ids `AUTHOR_ADA`, `AUTHOR_GRACE`, `BOOK_DUNE`, `BOOK_FOUNDATION` |
| `source/library/library.resolver.ts` | `@Resolver` / `@Query` / `@Mutation` / `@Arg` declarations and the `LibraryError` → `GraphQLError` mapping |
| `source/main.ts` | Bootstraps the `Application`; `graphql.enabled` mounts the isolated plugin |
| `tests/graphql.test.ts` | 24 integration tests via `createGraphQLHarness()` and an in-memory `Application` |

The seed contains two authors and two books (`Dune` 1965 by Ada, `Foundation`
1951 by Grace). `LibraryService` is the single source of truth: the same service
could feed REST controllers without touching the GraphQL schema.

## Configuration

```ts
graphql: {
  enabled: true,
  path: "/graphql",
  graphiql: "auto",
  introspection: "auto",
  limits: {depth: 10, complexity: 1_000, aliases: 50, timeoutMs: 5_000},
  subscriptions: {enabled: false, transports: ["sse"]},
}
```

`graphiql` and `introspection` are `"auto"`: on in development, off by default in
production. SSE subscriptions are disabled here; enable them when a resolver
returns an `AsyncIterable`.

## CLI

```bash
bun raiton graphql schema
bun raiton graphql schema --json
bun raiton graphql operations --json
bun raiton graphql check --baseline .raiton/manifest.json --json
```

## Tests

```bash
bun run test
```

The suite uses `createGraphQLHarness` (real parser, registry and executor, no
HTTP) plus an in-memory `Application` for the endpoint:

- exact query payloads with variables, aliases and field selection;
- case-insensitive/trimmed search, title ordering, `limit` behaviour;
- `null` for unknown ids, `[]` for an unknown author, fragments and
  `@skip` / `@include`, `__typename`;
- multiple operations with and without `operationName`, unknown operation;
- validation boundaries (`limit: 0` and `limit: 51`, malformed uuid, missing
  required argument) with `path` and `details`;
- create success, unknown author, duplicate title, seed untouched on failure;
- partial and empty updates, self-titled update, `BOOK_NOT_FOUND`,
  `AUTHOR_NOT_FOUND`, `BOOK_ALREADY_EXISTS`, invalid title;
- delete once, then `BOOK_NOT_FOUND`; partial data when one field fails;
- exact SDL signatures, `__schema` and `__type` introspection;
- HTTP: POST query, GET query with encoded variables, mutation via GET → `405`,
  missing body → `400`, invalid variables JSON → `400`, GraphiQL HTML,
  disabled introspection, domain errors keeping HTTP `200`.

> **Beta note**: in this pinned beta, `defineType()` pre-registers the type and
> then overwrites its SDL declaration with the bare name. The example therefore
> uses titled TypeBox schemas referenced directly by the operations, which
> produces a correct SDL. Once the bug is fixed, `defineType()` can replace them.

## Next steps

- [12-mcp](./../12-mcp) — the same service ideas exposed through MCP tools
- [05-validation](../05-validation) — TypeBox contracts on a REST controller
- [01-hello-world](../01-hello-world) — the minimal `Application`
