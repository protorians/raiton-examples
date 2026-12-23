# 05 — Middleware & guards

[English](./README.md) | **Français**

Intercepter les requêtes, partager un état dans `context.state`, protéger tout
un contrôleur avec un middleware et une seule route avec un guard nommé — tout
en conservant les en-têtes d'observabilité sur chaque réponse, y compris les
échecs.

- Framework : `raiton` `6.23.2-beta.51`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5715`, préfixe global `/api`

## Lancer

```bash
bun install              # depuis la racine du dépôt
bun run dev:middleware   # depuis la racine du dépôt
# ou
cd examples/05-middleware-guards && bun run dev
```

Le serveur écoute sur **http://localhost:5715** avec le préfixe `/api`.

## Routes

| Méthode | Chemin | Protection | Handler |
| --- | --- | --- | --- |
| `GET` | `/api/public` | Middleware global uniquement | `PublicController.open` |
| `GET` | `/api/public/protected` | `@Middleware(demoAuth)` sur la méthode | `protectedResource` |
| `GET` | `/api/admin/profile` | `@Middleware(demoAuth)` sur la classe | `profile` |
| `GET` | `/api/admin/dashboard` | Middleware de classe + `createGuardDecoration(adminOnly)` | `dashboard` |

## Contrat HTTP

### En-têtes d'observabilité

`requestContext` (monté par le bridge local `source/artifacts.bridge.ts`) mesure
la requête et résout un identifiant avant de passer la main à `next()`. Un
`try/finally` écrit les deux en-têtes **quel que soit le résultat** : succès,
`401`, `403`, `404` ou `405` du framework.

| En-tête | Valeur |
| --- | --- |
| `x-request-id` | L'identifiant client s'il correspond à `^[A-Za-z0-9._:+\/-]{1,128}$` ; sinon l'id généré par le framework (ex. `mxavdhzc-1-rjv8tiiz`) |
| `x-response-time` | Millisecondes entières suivies de `ms`, ex. `2ms` |

| Requête | `x-request-id` dans la réponse |
| --- | --- |
| `x-request-id: trace-123` | `trace-123` (réutilisé) |
| `x-request-id: A.b_c:d+e/f-1` | réutilisé (points, underscores, deux-points, `+`, `/`, `-` autorisés) |
| `x-request-id: bad id!` | remplacé par un id généré (espace et `!` hors du jeu autorisé) |
| `x-request-id: <129 caractères>` | remplacé par un id généré (128 max) |
| aucun en-tête | un id neuf à chaque requête |

### Authentification de démonstration (`demoAuth`)

Le token est volontairement fictif ; le rôle vient d'un en-tête `x-user-role`.
Trois refus distincts, tous en `401`, avec des codes différents :

| Requête | Statut | `errorCode` | `message` |
| --- | ---: | --- | --- |
| pas d'`Authorization` | `401` | `UNAUTHORIZED` | `Authentification requise` |
| `Authorization: Basic demo` | `401` | `UNAUTHORIZED` | `Authentification requise` |
| `Authorization: bearer demo` | `401` | `UNAUTHORIZED` | `Authentification requise` |
| `Authorization: Bearer` / `Bearer ` / `Bearer    ` | `401` | `UNAUTHORIZED` | `Authentification requise` |
| `Authorization: Bearer nope` | `401` | `INVALID_TOKEN` | `Jeton de démonstration invalide` |
| `Authorization: Bearer demo` | `200` | — | — |
| `Authorization: Bearer  demo  ` | `200` | — | le token est trimé |

La comparaison du schéma est sensible à la casse et exige le préfixe littéral
`Bearer `. Cet exemple n'envoie **pas** de `WWW-Authenticate` : les échecs sont
de simples `HttpException`, contrairement au plugin d'authentification de
[`06-auth-jwt`](../06-auth-jwt).

Quand le token est valide, le middleware stocke
`{id:"user_demo", role:"admin"|"member"}` dans `context.state.user` et dans
`request.user`, puis appelle `next()`.

### Liste blanche de rôle

`x-user-role` est une liste blanche, jamais un passthrough : seule la valeur
exacte `admin` accorde le rôle ; `Admin`, `ADMIN`, `administrator`, une valeur
vide ou un en-tête absent résolvent tous en `member`.

### Payloads des routes

| Requête | Statut | Corps |
| --- | ---: | --- |
| `GET /api/public` | `200` | `{"message":"Accessible sans authentification"}` (même avec un `Authorization` bidon) |
| `GET /api/public/protected` + token | `200` | `{"message":"Protégé par un middleware de route","user":{"id":"user_demo","role":"member"}}` |
| `GET /api/admin/profile` + token | `200` | `{"user":{"id":"user_demo","role":"member"}}` |
| `GET /api/admin/profile` + token + `x-user-role: admin` | `200` | `{"user":{"id":"user_demo","role":"admin"}}` |
| `GET /api/admin/dashboard` + token | `403` | `errorCode: "FORBIDDEN"`, message `Accès réservé aux administrateurs` |
| `GET /api/admin/dashboard` + token + `x-user-role: admin` | `200` | `{"message":"Bienvenue dans le tableau de bord","user":{"id":"user_demo","role":"admin"}}` |

### Ordre d'exécution

Le middleware de classe s'exécute avant les guards de méthode : un
`x-user-role: admin` forgé **sans** token répond `401 UNAUTHORIZED`, et avec un
token inconnu il répond `401 INVALID_TOKEN` — jamais `200`, jamais `403`.

Les erreurs du framework gardent leur enveloppe habituelle ; `POST /api/public`
(seul `GET` est enregistré) répond `405 METHOD_NOT_ALLOWED`, un chemin inconnu
répond `404 NOT_FOUND`, et les deux portent toujours les en-têtes
d'observabilité.

## Essayer

```bash
# Route publique : observer les en-têtes x-request-id / x-response-time
curl -i http://localhost:5715/api/public
# HTTP/1.1 200 OK
# x-request-id: …
# x-response-time: 1ms

# Réutiliser un identifiant client
curl -i -H 'x-request-id: trace-123' http://localhost:5715/api/public

# Route protégée par middleware de méthode
curl -i http://localhost:5715/api/public/protected
# HTTP/1.1 401 Unauthorized
curl -i -H 'authorization: Bearer demo' http://localhost:5715/api/public/protected
# HTTP/1.1 200 OK

# Un token inconnu obtient un code distinct
curl -i -H 'authorization: Bearer nope' http://localhost:5715/api/admin/profile
# {"error":true,…,"code":"INVALID_TOKEN","errorCode":"INVALID_TOKEN",…}

# Membre versus admin sur le dashboard gardé
curl -i -H 'authorization: Bearer demo' http://localhost:5715/api/admin/dashboard
# HTTP/1.1 403 Forbidden
curl -i -H 'authorization: Bearer demo' -H 'x-user-role: admin' \
     http://localhost:5715/api/admin/dashboard
# HTTP/1.1 200 OK

# La liste blanche est exacte : `Admin` est rétrogradé en membre
curl -H 'authorization: Bearer demo' -H 'x-user-role: Admin' \
     http://localhost:5715/api/admin/profile
# {"user":{"id":"user_demo","role":"member"}}

# Un rôle forgé ne contourne pas l'authentification
curl -i -H 'x-user-role: admin' http://localhost:5715/api/admin/dashboard
# HTTP/1.1 401 Unauthorized
```

> Le token et le rôle sont **fictifs** : cet exemple isole le mécanisme de
> middleware. Pour une vraie authentification, voir
> [`06-auth-jwt`](../06-auth-jwt).

## Ce que montre l'exemple

- `source/main.ts` — bootstrap : `Application` depuis `raiton.config.ts`
  (port `5715`, préfixe `/api`), puis le plugin OpenAPI hors production. Aucun
  middleware n'est enregistré à la main.
- `source/artifacts.bridge.ts` — bridge local : le descripteur
  `{middleware: requestContext}` ajoute le middleware global. `raiton.config.ts`
  pointe `artifacts.bridge` vers ce fichier ; les tests montent le même bridge
  via `BridgeLoader`.
- `source/middleware/request-context.middleware.ts` — middleware global :
  réutilise `context.state.requestId` quand le framework en a déjà résolu un,
  chronomètre la requête et écrit `x-request-id` / `x-response-time` dans un
  bloc `finally`.
- `source/middleware/demo-auth.middleware.ts` — authentification simulée :
  contrôle du schéma, du token vide, comparaison à `DEMO_TOKEN`, liste blanche
  de rôle, puis `context.state.user` et `request.user`.
- `source/guards/admin.guard.ts` — guard `adminOnly` (`{name, handler}`). Il
  renvoie `true` pour autoriser et lève `HttpException(…, 403, "FORBIDDEN")`
  pour arrêter la chaîne.
- `source/controllers/public.controller.ts` — une route ouverte et une route
  protégée uniquement par `@Middleware(demoAuth)`.
- `source/controllers/admin.controller.ts` — `@Middleware(demoAuth)` au niveau
  classe plus `@createGuardDecoration(adminOnly)` sur une seule méthode.
- `tests/middleware.test.ts` — 13 tests d'intégration via
  `Application.handle`.

## Concepts clés

### Middleware global, de classe, de méthode

Le middleware `requestContext` monté par le bridge s'exécute sur chaque requête.
`@Middleware` sur un contrôleur s'applique à toutes ses routes ; sur une méthode,
à cette route seule. `demoAuth` est utilisé des deux manières sans duplication.

### `context.state`

Middleware, guard et handler partagent le même objet d'état par requête.
Y stocker l'utilisateur (et sur `request.user` pour `@Req()`) permet au guard de
lire `context.state.user?.role`.

### Les guards arrêtent la chaîne

Un guard qui renvoie `false` laisserait le routage continuer ; cet exemple lève
une `HttpException`, donc le handler de route ne s'exécute jamais et la réponse
est une enveloppe `403` prévisible.

### Les en-têtes survivent aux échecs

Écrire les en-têtes après `await next()` sans `try/finally` les perdrait sur
`401`/`403`. Le `finally` garantit que logs et clients peuvent toujours
corréler un échec avec son request id.

### Corrélation, pas régénération

Le middleware n'invente jamais un second identifiant quand le framework en a
déjà produit un, et il ne fait confiance à un `x-request-id` client que s'il
respecte un jeu de caractères et une longueur conservateurs.

## Tests

```bash
bun run test
```

La suite est volontairement granulaire :

- **Bridge** — `createApp()` synchronise `raiton.config.ts`, charge
  `source/artifacts.bridge.ts`, monte les hooks, compile les contrôleurs puis
  monte le bridge, exactement comme le runtime.
- **Contexte de requête** — payload exact, formes des en-têtes, réutilisation
  d'un id client valide (simple et complexe), ids invalides ou trop longs
  remplacés, ids uniques par requête, en-têtes présents sur `401`, `403`, `404`
  et `405`.
- **Authentification** — en-tête absent, mauvais schéma, schéma en minuscules,
  tokens vides, code/message du token inconnu, token accepté avec espaces
  supplémentaires.
- **Périmètre de protection** — `/public` reste ouvert avec un token bidon, la
  route de méthode refuse sans token et accepte avec.
- **Guards** — membre `403`, admin `200`, liste blanche de rôle (`Admin`,
  `ADMIN`, `administrator`, vide), ordre middleware avant guard.

## Étapes suivantes

- [`06-auth-jwt`](../06-auth-jwt) — remplacer le token fictif par une vraie
  stratégie JWT, des rôles et des scopes.
- [`30-hooks`](../30-hooks) — observer les requêtes sans réécrire les handlers.
