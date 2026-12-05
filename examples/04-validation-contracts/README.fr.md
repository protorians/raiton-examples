# 04 — Validation & contrats

[English](./README.md) | **Français**

Validation **schema-first** avec la façade TypeBox de `raiton/contracts`. Un
seul schéma produit le type TypeScript, la validation runtime, la documentation
OpenAPI et les exemples consommés par les outils.

- Framework : `raiton` `6.20.1-beta.42`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5714`, préfixe global `/api`

## Lancer

```bash
bun install              # depuis la racine du dépôt
bun run dev:contracts    # depuis la racine du dépôt
# ou
cd examples/04-validation-contracts && bun run dev
```

Le serveur écoute sur **http://localhost:5714** avec le préfixe `/api`. Ouvrez
<http://localhost:5714/api/docs> pour parcourir la page OpenAPI générée.

## Routes

| Méthode | Chemin | Contrat d'entrée | Contrat de sortie |
| --- | --- | --- | --- |
| `GET` | `/api/users` | `UserListQuerySchema` (`role`, `q`, `email`) | `User[]` |
| `GET` | `/api/users/:id` | `params.id` UUID | `User` |
| `POST` | `/api/users` | `CreateUserSchema` | `User` (`201`) |
| `PATCH` | `/api/users/:id` | `params.id` + `UpdateUserSchema` | `User` |
| `PUT` | `/api/users/:id` | `params.id` + `ReplaceUserSchema` | `User` |
| `POST` | `/api/users/:id/promote` | `params.id` UUID | `User` |
| `DELETE` | `/api/users/:id` | `params.id` UUID | `204` |
| `GET` | `/api/docs` | — | Page OpenAPI (hors production) |
| `GET` | `/api/docs/json` | — | Document OpenAPI 3.0.0 brut |

## Contrats

```ts
UserSchema          {id: uuid, email: email, name: 2..80, role: "admin"|"member", createdAt: string}
CreateUserSchema    {email: email, name: 2..80, age?: integer >= 18}
UpdateUserSchema    {email?: email, name?: 2..80}
ReplaceUserSchema   {email: email, name: 2..80}  // additionalProperties: false
UserListQuerySchema {role?: "admin"|"member", q?: 1..40, email?: email}
UserIdParamsSchema  {id: uuid}
UserListSchema      User[]
```

`Infer<typeof Schema>` déduit les types TypeScript ; les options JSON Schema
(`format`, `minLength`, `maximum`, `minimum`) restent sérialisables, donc les
mêmes objets alimentent OpenAPI.

## Contrat HTTP

Le stockage contient toujours un utilisateur initial : `Ada Lovelace`,
`ada@example.com`, rôle `admin`.

### Création

| Requête | Statut | Corps |
| --- | ---: | --- |
| `POST /api/users {"email":"grace@example.com","name":"Grace Hopper","age":30}` | `201` | `{"statusCode":201,"data":{"id":"<uuid>","email":"grace@example.com","name":"Grace Hopper","role":"member","createdAt":"…"}}` |
| idem avec `"age":18` ou `"age":200` | `201` | `18` est la borne basse incluse ; `age` n'est pas stocké |
| `{"age":17,…}` | `400` | détails `[{path:"age",code:"invalid_number",message:"Expected integer to be greater or equal to 18"}]` |
| `{"age":"30",…}` | `400` | `path:"age"`, `code:"invalid_number"`, `message:"Expected integer"` |
| `{"name":"B",…}` / `{"name":"x".repeat(81),…}` | `400` | `path:"name"`, `code:"invalid_string"` (longueur 2..80) |
| `{"email":"invalide","name":"A"}` | `400` | un problème par champ, chemins `email` et `name` |
| `{}` | `400` | deux problèmes par champ manquant (`Expected required property`, puis `Expected string`) |

### Lecture et filtres

`q` matche le nom **ou** l'email, insensible à la casse ; `email` est une
correspondance exacte, insensible à la casse ; `role` est comparé littéralement.

| Requête | Statut | Corps |
| --- | ---: | --- |
| `GET /api/users?role=member` | `200` | uniquement le membre créé |
| `GET /api/users?role=admin` | `200` | l'utilisateur initial Ada |
| `GET /api/users?q=ada` ou `?q=HOPPER` | `200` | un utilisateur correspondant |
| `GET /api/users?q=GRACE%40EXAMPLE` | `200` | `q` matche aussi l'email |
| `GET /api/users?email=ADA%40EXAMPLE.COM` | `200` | un utilisateur, adresse exacte |
| `GET /api/users?email=unknown%40example.com` | `200` | `[]`, pas un `404` |
| `GET /api/users?role=admin&q=grace` | `200` | `[]` (les filtres se combinent) |
| `GET /api/users?q=` | `400` | `path:"query.q"` |
| `GET /api/users?q=<41 caractères>` | `400` | `Expected string length less or equal to 40` |
| `GET /api/users?q=<40 caractères>` | `200` | accepté, `[]` |
| `GET /api/users?role=root` / `?role=ADMIN` | `400` | `path:"query.role"` (union sensible à la casse) |
| `GET /api/users?email=nope` | `400` | `path:"query.email"`, `code:"invalid_format"` |

### Paramètres de chemin

| Requête | Statut | Corps |
| --- | ---: | --- |
| `GET /api/users/<uuid>` | `200` | l'utilisateur |
| `GET /api/users/pas-un-uuid` | `400` | `details[0].path: "params.id"` |
| `DELETE /api/users/pas-un-uuid` | `400` | `params.id`, le handler ne s'exécute pas |
| `DELETE /api/users/<uuid-inconnu>` | `404` | `errorCode: "USER_NOT_FOUND"`, message `Utilisateur introuvable` |
| `DELETE /api/users/<uuid>` | `204` | vide ; un second appel est `404` |

### Mises à jour

`PATCH` est permissif : chaque champ est optionnel et les clés inconnues sont
ignorées silencieusement. `PUT` est strict : les deux champs sont requis et les
clés inconnues sont refusées — c'est la différence observable entre les deux
verbes.

| Requête | Statut | Corps |
| --- | ---: | --- |
| `PATCH /api/users/:id {"name":"Ada Byron"}` | `200` | `{…, "name":"Ada Byron"}` ; `email`, `role`, `createdAt` préservés |
| `PATCH /api/users/:id {}` ou `{"isAdmin":true}` | `200` | no-op inchangé, `isAdmin` n'apparaît jamais |
| `PATCH /api/users/:id {"email":"pas-un-email"}` | `400` | `path:"body.email"` |
| `PATCH /api/users/:id {"name":"A"}` ou `{"name":null}` | `400` | `path:"body.name"` |
| `PUT /api/users/:id {"email":"hopper@example.com","name":"Grace M. Hopper"}` | `200` | remplace les deux champs, conserve `id`, `role`, `createdAt` |
| `PUT /api/users/:id {"email":"hopper@example.com"}` | `400` | problème sur `body.name` |
| `PUT /api/users/:id {…,"isAdmin":true}` | `400` | `[{path:"body.isAdmin",code:"invalid_object",message:"Unexpected property"}]` |

### Promotion

| Requête | Statut | Corps |
| --- | ---: | --- |
| `POST /api/users/<uuid-membre>/promote` | `200` | `{…,"role":"admin"}` |
| même appel à nouveau, ou sur l'admin initial | `409` | `errorCode: "ALREADY_ADMIN"`, message `L'utilisateur est déjà administrateur` |
| `POST /api/users/<uuid-inconnu>/promote` | `404` | `USER_NOT_FOUND` |

### Enveloppe de validation

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "VALIDATION_ERROR",
  "message": "Invalid request",
  "statusCode": 400,
  "details": [{"path": "query.email", "code": "invalid_format", "message": "Expected string to match 'email' format"}],
  "docsUrl": "https://github.com/protorians/raiton/blob/main/docs/user-guide/recipes/contracts.md",
  "requestId": "…",
  "hint": "The handler was not executed. Fix the listed fields and retry."
}
```

Les chemins sont préfixés par la partie validée : nus (`email`) pour
`@Input(Schema)` sur le corps, `body.*`, `params.*` et `query.*` pour
`@Input({params, body, query})`. Les erreurs levées avec `HttpException`
(`USER_NOT_FOUND`, `ALREADY_ADMIN`) conservent l'enveloppe du framework et
ajoutent `errorCode`.

## Essayer

```bash
curl http://localhost:5714/api/users
# [{"id":"…","email":"ada@example.com","name":"Ada Lovelace","role":"admin","createdAt":"…"}]

curl -X POST http://localhost:5714/api/users \
  -H 'content-type: application/json' \
  -d '{"email":"grace@example.com","name":"Grace Hopper","age":30}'
# {"statusCode":201,"data":{"id":"…","…":"…","role":"member"}}

# Refusé avant le handler
curl -i -X POST http://localhost:5714/api/users \
  -H 'content-type: application/json' \
  -d '{"email":"invalide","name":"A"}'
# HTTP/1.1 400 Bad Request
# {"error":true,…,"code":"VALIDATION_ERROR","details":[…]}

curl -i 'http://localhost:5714/api/users?email=nope'
curl -i 'http://localhost:5714/api/users?role=ADMIN'

curl -X PATCH http://localhost:5714/api/users/<uuid> \
  -H 'content-type: application/json' -d '{"name":"Ada Byron"}'

curl -X PUT http://localhost:5714/api/users/<uuid> \
  -H 'content-type: application/json' \
  -d '{"email":"hopper@example.com","name":"Grace M. Hopper","isAdmin":true}'
# {"details":[{"path":"body.isAdmin","code":"invalid_object",…}]}

curl -X POST http://localhost:5714/api/users/<uuid>/promote
curl -i -X POST http://localhost:5714/api/users/<uuid>/promote
# HTTP/1.1 409 Conflict

curl -s http://localhost:5714/api/docs/json | jq '.paths | keys'
# ["/users/", "/users/:id", "/users/:id/promote"]
```

## Ce que montre l'exemple

- `source/main.ts` — bootstrap : `Application` depuis `raiton.config.ts`
  (port `5714`, préfixe `/api`), plugin OpenAPI enregistré hors production.
- `source/users/user.contract.ts` — tous les contrats au même endroit :
  `UserSchema`, `CreateUserSchema`, `UpdateUserSchema`, `ReplaceUserSchema`
  strict, `UserListQuerySchema`, `UserIdParamsSchema`, `UserListSchema`, et
  leurs types `Infer`.
- `source/controllers/users.controller.ts` — câblage `@Input` / `@Output` :
  non préfixé pour le corps de création, préfixé (`params`, `body`, `query`)
  pour les parties composites. Les handlers filtrent le stockage en mémoire ;
  `@Example` publie un exemple exécutable.
- `tests/contracts.test.ts` — 17 tests d'intégration via
  `Application.handle`, plus des appels directs à `validateContract` et des
  assertions sur le document OpenAPI.

## Concepts clés

### Un schéma, trois sorties

`CreateUserSchema` est un validateur runtime, la source du type `CreateUser`
(`Infer`) et le corps de requête OpenAPI. Aucune duplication entre validation
et documentation.

### Chemins nus versus préfixés

`@Input(CreateUserSchema)` valide le corps et rapporte des chemins nus
(`email`, `age`). `@Input({params, body})` valide plusieurs parties et préfixe
chaque problème (`params.id`, `body.name`), ce qui permet de distinguer un UUID
malformé d'un corps invalide.

### PATCH permissif, PUT strict

`UpdateUserSchema` n'a que des champs optionnels et autorise les propriétés
supplémentaires : un `PATCH` vide ou avec clé inconnue est un no-op valide.
`ReplaceUserSchema` passe `additionalProperties: false`, donc `PUT` refuse les
fautes de frappe avec `invalid_object / Unexpected property`.

### Contrats hors HTTP

`validateContract(schema, value)` renvoie `{success, value?, issues}`, où chaque
problème porte `path`, `code`, `message`, et souvent `expected` / `received`.
C'est le même moteur que les décorateurs, sans requête ni réponse.

### Sortie OpenAPI

`/api/docs/json` renvoie un document OpenAPI **3.0.0**. Les chemins gardent la
notation du routeur (`/users/` avec slash final, `/users/:id` avec deux-points),
les contrats d'entrée sont inlinés dans `requestBody`, les contrats de sortie
deviennent les schémas de réponse, `@Example` est exporté en
`x-raiton-examples`, et les erreurs de validation apparaissent à la fois dans
`responses.400` et dans `x-raiton-errors`. La réponse de succès documentée est
`200` même quand le statut runtime est `201`. `/api/docs` sert la page HTML qui
pointe vers `docs/json`.

## Tests

```bash
bun run test
bun run verify            # exécute les entrées @Example déclarées
bun raiton openapi export --out openapi.json
```

La suite est volontairement granulaire :

- **Création** — payload `201` exact, formes UUID et ISO, bornes d'âge
  (`17` / `18` / `200` / `"30"`), bornes de nom (`1` / `2` / `80` / `81`),
  champs requis manquants sans exécution du handler.
- **Lecture et query** — rôle, `q` sur le nom et l'email, correspondance exacte
  d'`email`, résultats vides, bornes de `q` (`0` / `40` / `41`), union de rôles
  sensible à la casse, `query.email` malformé.
- **Params composites** — préfixe `params.id` sur `GET` / `DELETE`, fusionné
  avec les problèmes de corps sur `PATCH`.
- **Mises à jour** — `PATCH` partiel, no-ops vides ou à clé inconnue, email /
  nom / `null` invalides, `PUT` strict, propriété inattendue, UUID inconnu.
- **Promotion et suppression** — promotion unique, conflit sur l'admin initial,
  UUID malformé versus inconnu.
- **Contrats et OpenAPI** — succès / problèmes de `validateContract` avec
  `expected` / `received`, version du document, chemins, paramètres de query,
  corps de requête inliné, `x-raiton-examples`, `x-raiton-errors`, page HTML.

## Étapes suivantes

- [`05-middleware-guards`](../05-middleware-guards) — rejeter les requêtes
  avant la validation avec des middlewares et des guards.
- [`06-auth-jwt`](../06-auth-jwt) — authentifier les appelants et combiner
  rôles et scopes.
