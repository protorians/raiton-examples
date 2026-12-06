# 13 — GraphQL

[English](./README.md) | **Français**

Une API GraphQL isolée : contrats TypeBox titrés, queries, mutations, validation
des arguments, génération du SDL et endpoint HTTP. Le routeur REST n'est pas
modifié.

- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5723`, préfixe global `/api`
- Endpoint : `POST /api/graphql`
- GraphiQL : `GET /api/graphql` quand `graphiql` est activé
- Introspection : `auto` (activée en développement)

```bash
bun install            # depuis la racine du dépôt
bun run dev:graphql    # depuis la racine du dépôt
# ou
cd examples/13-graphql && bun run dev
```

## Schéma

`source/library/library.contract.ts` déclare des schémas TypeBox titrés — le
titre devient le nom du type GraphQL et le même schéma valide l'entrée runtime :

| Type | Champs |
| --- | --- |
| `Book` | `id: ID!`, `title: String!`, `year: Int!`, `authorId: ID!` |
| `Author` | `id: ID!`, `name: String!`, `country: String!` |
| `CreateBookInput` | `title: String!` (1–120), `year: Int!` (`>= 0`), `authorId: ID!` (uuid) |
| `UpdateBookInput` | `title`, `year`, `authorId` — tous optionnels |

`source/library/library.resolver.ts` déclare toutes les opérations :

| Opération | Type | Arguments | Résultat |
| --- | --- | --- | --- |
| `books(search?, limit = 10)` | query | `search: String`, `limit: Int` (1–50, défaut 10) | `[Book]!` |
| `book(id)` | query | `id: ID!` (uuid) | `Book` (`null` si inconnu) |
| `author(id)` | query | `id: ID!` (uuid) | `Author` (`null` si inconnu) |
| `booksByAuthor(authorId, limit = 10)` | query | `authorId: ID!`, `limit: Int` (1–50) | `[Book]!` (`[]` si auteur inconnu) |
| `createBook(input)` | mutation | `input: CreateBookInput!` | `Book!` |
| `updateBook(id, input)` | mutation | `id: ID!`, `input: UpdateBookInput!` | `Book!` |
| `deleteBook(id)` | mutation | `id: ID!` | `Book!` (dernière représentation) |

SDL généré (extrait, imprimé par `harness.sdl()`) :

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

## Règles métier

- `books()` rogne puis minuscule `search`, filtre sur le titre, trie avec
  `localeCompare` et borne `limit` à `[1, 50]` (défaut 10).
- `booksByAuthor()` traite un auteur inconnu comme une relation vide, pas comme
  une erreur.
- `createBook` et `updateBook` exigent un auteur existant (`AUTHOR_NOT_FOUND`) et
  un titre unique, comparé sans tenir compte de la casse après rognage
  (`BOOK_ALREADY_EXISTS`). Une mise à jour peut conserver son propre titre.
- Un `UpdateBookInput` vide est un patch valide sans effet.
- `updateBook` et `deleteBook` sur un identifiant inconnu renvoient
  `BOOK_NOT_FOUND`.

## Contrat d'erreur

Les erreurs de champ GraphQL sont renvoyées **avec le statut HTTP 200** : les
détails de statut vivent dans `extensions`. Les échecs de requête (document
malformé, corps absent) utilisent un statut HTTP 4xx.

| `extensions.code` | `extensions.statusCode` | Statut HTTP | Cause |
| --- | --- | --- | --- |
| `VALIDATION_ERROR` | `400` | `200` | Argument ou entrée non conforme à son schéma TypeBox |
| `BOOK_NOT_FOUND` | `404` | `200` | Identifiant de livre inconnu dans `updateBook` / `deleteBook` |
| `AUTHOR_NOT_FOUND` | `404` | `200` | `authorId` inconnu dans `createBook` / `updateBook` |
| `BOOK_ALREADY_EXISTS` | `409` | `200` | Titre déjà utilisé par un autre livre |
| `GRAPHQL_VALIDATION_ERROR` | `400` | `400` / `200` | Erreur de parse/sélection, plusieurs opérations sans `operationName`, corps absent, JSON de variables invalide |
| `GRAPHQL_OPERATION_NOT_FOUND` | `400` | `200` | `operationName` absent du document |
| `GRAPHQL_MUTATION_VIA_GET` | `405` | `405` | Mutation envoyée en `GET` |
| `GRAPHQL_INTROSPECTION_DISABLED` | `400` | `200` | `__schema` / `__type` alors que `introspection` est désactivée |

Une erreur de validation porte le chemin du champ et les issues du schéma :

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

Un champ en échec n'interrompt pas le document : les champs voisins sont résolus.

```json
{
  "data": {"failing": null, "removed": {"id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"}},
  "errors": [{"message": "Livre introuvable : …", "path": ["failing"], "extensions": {"code": "BOOK_NOT_FOUND", "statusCode": 404}}]
}
```

## Contrat HTTP

| Méthode | Chemin | Corps | Statuts | Remarques |
| --- | --- | --- | --- | --- |
| `POST` | `/api/graphql` | `{query, variables?, operationName?}` | `200`, `400` | Corps absent → `400 A GraphQL request body is required` |
| `GET` | `/api/graphql?query=…&variables=…` | — | `200`, `400`, `405` | Query uniquement ; page GraphiQL si `query` est absent et `graphiql` actif |
| `GET` | `/api/graphql` | — | `200` | Page GraphiQL (`graphiql: true`) |

- Plusieurs opérations dans un même document exigent `operationName`
  (`operationName is required when the document contains several operations`).
- JSON de `variables` invalide en `GET` → `400 Invalid variables JSON`.
- Un corps POST non-objet est traité comme un document sans query →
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

## Ce que montre l'exemple

| Fichier | Rôle |
| --- | --- |
| `source/library/library.contract.ts` | Schémas TypeBox titrés `Book`, `Author`, `CreateBookInput`, `UpdateBookInput` et types inférés |
| `source/library/library.service.ts` | `LibraryService` (singleton) : `list`, `getBook`, `getAuthor`, `hasAuthor`, `findByTitle`, `listByAuthor`, `create`, `update`, `remove`, `reset` ; `LibraryError` typée et identifiants seedés `AUTHOR_ADA`, `AUTHOR_GRACE`, `BOOK_DUNE`, `BOOK_FOUNDATION` |
| `source/library/library.resolver.ts` | Déclarations `@Resolver` / `@Query` / `@Mutation` / `@Arg` et mapping `LibraryError` → `GraphQLError` |
| `source/main.ts` | Démarre l'`Application` ; `graphql.enabled` monte le plugin isolé |
| `tests/graphql.test.ts` | 24 tests d'intégration via `createGraphQLHarness()` et une `Application` en mémoire |

Le seed contient deux auteurs et deux livres (`Dune` 1965 par Ada, `Foundation`
1951 par Grace). `LibraryService` est l'unique source de vérité : le même service
pourrait alimenter des contrôleurs REST sans toucher au schéma GraphQL.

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

`graphiql` et `introspection` valent `"auto"` : actifs en développement,
désactivés par défaut en production. Les abonnements SSE sont désactivés ici ;
activez-les si un resolver retourne un `AsyncIterable`.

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

La suite utilise `createGraphQLHarness` (parser, registre et exécuteur réels,
sans HTTP) et une `Application` en mémoire pour l'endpoint :

- payloads exacts avec variables, alias et sélection de champs ;
- recherche insensible à la casse et rognée, tri par titre, comportement de
  `limit` ;
- `null` pour un identifiant inconnu, `[]` pour un auteur inconnu, fragments et
  `@skip` / `@include`, `__typename` ;
- plusieurs opérations avec et sans `operationName`, opération inconnue ;
- bornes de validation (`limit: 0` et `limit: 51`, uuid malformé, argument
  requis manquant) avec `path` et `details` ;
- création réussie, auteur inconnu, titre dupliqué, seed intact en cas d'échec ;
- mises à jour partielles et vides, mise à jour conservant son titre,
  `BOOK_NOT_FOUND`, `AUTHOR_NOT_FOUND`, `BOOK_ALREADY_EXISTS`, titre invalide ;
- suppression unique, puis `BOOK_NOT_FOUND` ; données partielles quand un champ
  échoue ;
- signatures SDL exactes, introspection `__schema` et `__type` ;
- HTTP : query en POST, query en GET avec variables encodées, mutation en GET →
  `405`, corps absent → `400`, JSON de variables invalide → `400`, page GraphiQL,
  introspection désactivée, erreurs de domaine conservant le statut `200`.

> **Note bêta** : dans cette version épinglée, `defineType()` pré-enregistre le
> type puis écrase sa déclaration SDL par son seul nom. L'exemple utilise donc
> des schémas TypeBox titrés directement référencés par les opérations, ce qui
> produit un SDL correct. Une fois le bogue corrigé, `defineType()` peut les
> remplacer.

## Étapes suivantes

- [12-mcp](./../12-mcp) — les mêmes idées de service exposées en outils MCP
- [05-validation](../05-validation) — contrats TypeBox sur un contrôleur REST
- [01-hello-world](../01-hello-world) — l'`Application` minimale
