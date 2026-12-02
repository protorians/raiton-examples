# 13 — GraphQL

API GraphQL isolée : contrats TypeBox, queries, mutations, validation des
arguments, SDL et endpoint HTTP. Le routeur REST n'est pas modifié.

## Lancer l'exemple

```bash
bun run dev:graphql
```

Serveur : **http://localhost:5723**, préfixe `/api`.

- Endpoint : `POST http://localhost:5723/api/graphql`
- GraphiQL : `GET http://localhost:5723/api/graphql` en développement
- Introspection : auto en développement

## Schéma

`source/library/library.contract.ts` définit les schémas TypeBox titrés
`Book`, `Author` et `CreateBookInput`. Le titre devient le nom du type GraphQL ;
les mêmes schémas valident les arguments et les entrées.

`source/library/library.resolver.ts` déclare :

| Opération | Type | Arguments | Résultat |
| --- | --- | --- | --- |
| `books(search?, limit = 10)` | query | recherche + limite | `[Book]!` |
| `book(id)` | query | identifiant UUID | `Book` |
| `author(id)` | query | identifiant UUID | `Author` |
| `createBook(input)` | mutation | `CreateBookInput!` | `Book` |

Un argument invalide est rejeté **avant** l'exécution du resolver avec
`extensions.code = "VALIDATION_ERROR"`.

```bash
curl -s http://localhost:5723/api/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"{ books(limit: 2) { id title year } }"}'

curl -s http://localhost:5723/api/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"query($id: ID!){ book(id: $id){ title authorId } }","variables":{"id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}}'

curl -s http://localhost:5723/api/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"mutation { createBook(input: {title: \"New Book\", year: 2024, authorId: \"11111111-1111-4111-8111-111111111111\"}) { id title } }"}'
```

Une mutation envoyée en `GET` est refusée avec `405` et
`GRAPHQL_MUTATION_VIA_GET`.

## Ce que montre l'exemple

- `@Resolver`, `@Query`, `@Mutation`, `@Arg` : enregistrement déclaratif du
  schéma et des handlers.
- Contrats TypeBox titrés : validation runtime, types TypeScript et noms SDL.
- `@Arg` avec `required: false` et `defaultValue` pour les arguments optionnels.
- Injection du `LibraryService` dans le resolver.
- `graphql.enabled` dans `raiton.config.ts` : plugin isolé, routes POST/GET,
  GraphiQL et introspection pilotés par l'environnement.
- Limites déclarées (`depth`, `complexity`, `aliases`, `timeoutMs`).

> **Note bêta** : dans `raiton@6.19.0-beta.39`, `defineType()` enregistre le
> type puis écrase sa déclaration SDL par son seul nom. L'exemple utilise donc
> des schémas TypeBox titrés directement référencés par les opérations, ce qui
> produit un SDL correct. Le jour où le bogue est corrigé, `defineType()` peut
> remplacer ces schémas.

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
désactivés par défaut en production. Les abonnements SSE sont désactivés dans
cet exemple ; activez-les si un resolver retourne un `AsyncIterable`.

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

Les tests utilisent `createGraphQLHarness` (parser, registre et exécuteur
réels, sans HTTP) et une `Application` en mémoire pour l'endpoint :

- query avec variables, alias et sélection de champs ;
- limite et lecture par identifiant ;
- mutation, validation d'entrée avant resolver ;
- SDL avec types, input et opérations ;
- endpoint HTTP et refus d'une mutation en GET.
