# 06 — Auth JWT

[English](./README.md) | **Français**

Authentification **opt-in** avec une stratégie JWT HS256, des rôles, des scopes,
une route publique, une route à authentification optionnelle et une vue
curatée des claims.

- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5716`, préfixe global `/api`

## Préparer l'environnement

```bash
cp .env.example .env
bun install              # depuis la racine du dépôt
bun run dev:auth         # depuis la racine du dépôt
# ou
cd examples/06-auth-jwt && bun run dev
```

Le serveur écoute sur **http://localhost:5716** avec le préfixe `/api`. Le
secret est lu depuis `AUTH_JWT_SECRET` (`JWT_SECRET_ENV` dans
`source/auth/auth.constants.ts`) ; `raiton.config.ts` fixe la stratégie en
`HS256`, l'émetteur `raiton-examples` et l'audience `raiton-examples-api`. En
production, utilisez un fournisseur d'identité et privilégiez RS256/JWKS.

## Générer un token de démonstration

```bash
bun run token           # membre, sans scope
bun run token admin     # admin, scope reports:read
```

Le script signe un token avec `AUTH_JWT_SECRET`, `sub` `user_member` /
`user_admin`, les `roles` correspondants, un tableau `scopes` optionnel,
l'émetteur/l'audience configurés et un `exp` d'une heure.

## Routes

| Méthode | Chemin | Politique |
| --- | --- | --- |
| `GET` | `/api/auth/public` | Publique (`@Public`) |
| `GET` | `/api/auth/me` | JWT obligatoire |
| `GET` | `/api/auth/admin` | JWT + rôle `admin` |
| `GET` | `/api/auth/reports` | JWT + scope `reports:read` |
| `GET` | `/api/auth/audit` | JWT + rôles `admin` **et** `auditor` + scope `reports:read` |
| `GET` | `/api/auth/claims` | JWT, renvoie des claims curatés |
| `GET` | `/api/auth/optional` | JWT optionnel |

## Contrat HTTP

### Payloads de succès

| Requête | Statut | Corps |
| --- | ---: | --- |
| `GET /api/auth/public` | `200` | `{"message":"Cette route ne demande aucun token"}` |
| `GET /api/auth/me` + token membre | `200` | `{"id":"user_member","strategy":"jwt","roles":["member"],"scopes":[]}` |
| `GET /api/auth/me` + token admin | `200` | `{"id":"user_admin","strategy":"jwt","roles":["admin"],"scopes":["reports:read"]}` |
| `GET /api/auth/admin` + token admin | `200` | `{"message":"Réservé aux administrateurs","user":{…}}` |
| `GET /api/auth/reports` + token admin | `200` | `{"message":"Rapports accessibles","user":{…}}` |
| `GET /api/auth/audit` + `admin` + `auditor` + scope | `200` | `{"message":"Journal d'audit accessible","user":{"roles":["auditor","admin"],…}}` |
| `GET /api/auth/claims` | `200` | `{"id":"user_claims","issuer":"raiton-examples","audience":"raiton-examples-api","issuedAt":<epoch>,"expiresAt":<epoch>}` |
| `GET /api/auth/optional` sans token | `200` | `{"authenticated":false,"user":null}` |
| `GET /api/auth/optional` + token | `200` | `{"authenticated":true,"user":{…}}` |

### `401` — problèmes d'identifiants

Chaque `401` porte `code: "UNAUTHENTICATED"`, l'URL de documentation
d'authentification et `WWW-Authenticate: Bearer realm="raiton"`.

| Requête | `message` | Cause |
| --- | --- | --- |
| pas d'en-tête `Authorization`, ou `Bearer ` avec un token vide | `Authentication required` | identifiant absent |
| token syntaxiquement invalide (`token-invalide`, `a.b`, `a.b.c`, `...`) | `Malformed credentials` | JWS non décodable |
| mauvaise signature, mauvais `iss`, mauvaise `aud`, mauvais `alg` | `Invalid credentials` | vérification échouée |
| correctement signé mais `exp` dépassé | `Credentials expired` | token expiré |

### `403` — droits insuffisants

Un token valide avec les mauvais rôles ou scopes obtient
`code: "FORBIDDEN"`, message `Insufficient permissions`, et **aucun** en-tête
`WWW-Authenticate` (les identifiants sont bons, pas les permissions).

| Requête | Statut | Pourquoi |
| --- | ---: | --- |
| `/api/auth/admin` avec un token `member`, ou des rôles `["Admin"]` | `403` | la correspondance de rôle est exacte et sensible à la casse |
| `/api/auth/reports` avec le scope `reports:read:all` | `403` | pas de matching par préfixe |
| `/api/auth/reports` avec `scopes: ["reports:read other"]` | `403` | une seule chaîne est un seul scope, pas deux |
| `/api/auth/audit` avec `admin` + scope mais sans `auditor` | `403` | les rôles se combinent en **ET** |
| `/api/auth/audit` avec `admin` + `auditor` mais sans scope | `403` | les scopes sont requis aussi |
| `/api/auth/audit` avec seulement `auditor` + scope | `403` | les deux rôles sont requis |

### Exceptions au niveau route

- `@Public()` désactive complètement l'authentification : `/api/auth/public`
  répond `200` même avec un token invalide, car le token n'est jamais parsé.
- `@Authenticate({strategies: ["jwt"], optional: true})` ne relaxe que le cas
  de l'identifiant **absent**. Un token **présent mais malformé** répond
  toujours `401 Malformed credentials`.

### Claims

`/api/auth/claims` expose une vue curatée du payload vérifié : `id` (`sub`),
`issuer` (`iss`), `audience` (`aud`), `issuedAt` (`iat`) et `expiresAt` (`exp`).
Les rôles, les scopes et le token/signature brut ne sont jamais renvoyés.

## Essayer

```bash
TOKEN=$(bun run token)
ADMIN=$(bun run token admin)

curl http://localhost:5716/api/auth/public
# {"message":"Cette route ne demande aucun token"}

curl -i http://localhost:5716/api/auth/me
# HTTP/1.1 401 Unauthorized
# www-authenticate: Bearer realm="raiton"
# {"error":true,…,"code":"UNAUTHENTICATED","message":"Authentication required",…}

curl -H "authorization: Bearer $TOKEN" http://localhost:5716/api/auth/me
# {"id":"user_member","strategy":"jwt","roles":["member"],"scopes":[]}

curl -i -H "authorization: Bearer $TOKEN" http://localhost:5716/api/auth/admin
# HTTP/1.1 403 Forbidden
# {"error":true,…,"code":"FORBIDDEN","message":"Insufficient permissions",…}

curl -H "authorization: Bearer $ADMIN" http://localhost:5716/api/auth/admin
curl -H "authorization: Bearer $ADMIN" http://localhost:5716/api/auth/reports
# les deux 200

curl -i -H "authorization: Bearer $ADMIN" http://localhost:5716/api/auth/audit
# 403 : il manque `auditor`

curl -i -H "authorization: Bearer nope" http://localhost:5716/api/auth/me
# 401 "Malformed credentials"
curl -i -H "authorization: Bearer nope" http://localhost:5716/api/auth/public
# 200 : @Public() ne lit jamais le token

curl http://localhost:5716/api/auth/optional
# {"authenticated":false,"user":null}
curl -i -H "authorization: Bearer nope" http://localhost:5716/api/auth/optional
# 401 "Malformed credentials"

curl -H "authorization: Bearer $ADMIN" http://localhost:5716/api/auth/claims
# {"id":"user_admin","issuer":"raiton-examples","audience":"raiton-examples-api","issuedAt":…,"expiresAt":…}
```

## Ce que montre l'exemple

- `source/main.ts` — bootstrap : `Application` depuis `raiton.config.ts`
  (port `5716`, préfixe `/api`, `auth.enabled`, `defaultStrategy: "jwt"`), plus
  le plugin OpenAPI hors production.
- `source/auth/auth.constants.ts` — `JWT_SECRET_ENV`, `JWT_ISSUER`,
  `JWT_AUDIENCE`, partagés par la config, le signeur de démonstration et les
  tests.
- `source/auth/demo-token.ts` — `signDemoToken({sub, roles, scopes, ttlSec})` :
  signature HS256 avec `node:crypto`, pour que l'exemple tourne sans
  fournisseur d'identité externe.
- `source/controllers/auth.controller.ts` — `@Authenticate("jwt")` sur la
  classe, `@Public()` sur une méthode, `@Roles` / `@Scopes` / politiques
  combinées, `@CurrentUser()` et la vue curatée `/claims`.
- `tests/auth.test.ts` — 13 tests d'intégration ; `AuthManager` et la stratégie
  JWT sont configurés en mémoire dans `beforeAll`, sans serveur ni
  fournisseur.

## Concepts clés

### L'authentification est opt-in

Rien n'est protégé sans `@Authenticate` (classe ou méthode). `@Public()` crée
une exception dans un contrôleur authentifié au lieu de déplacer la route
ailleurs.

### Rôles et scopes exacts

`raiton.config.ts` fixe `roles.match: "exact"` et `scopes.match: "exact"`.
`Admin` n'est pas `admin`, `reports:read:all` n'est pas `reports:read`, et le
séparateur déclaré s'applique à des claims déjà sous forme de chaîne — un JWT
devrait porter des tableaux.

### Combiner les politiques

`@Roles("admin", "auditor")` exige **tous** les rôles listés ; `@Scopes` exige
tous les scopes listés ; les deux décorateurs se combinent en ET. Un rôle
manquant suffit pour un `403`, même avec un token valide et le bon scope.

### Codes d'échec distincts

Le framework sépare identifiant absent (`Authentication required`), malformé
(`Malformed credentials`), invalide (`Invalid credentials`) et expiré
(`Credentials expired`), tous sous `code: "UNAUTHENTICATED"`, et réserve
`FORBIDDEN` aux appelants authentiques mais non autorisés. Les clients peuvent
brancher sur le message sans analyser de prose.

### Claims sans fuite

`@CurrentUser()` expose le principal vérifié, dont `attributes` (le payload
décodé). Le handler choisit les claims à renvoyer : `/claims` ne répercute
jamais le token, la signature ni les claims inutiles.

## Tests

```bash
bun run test
```

La suite est volontairement granulaire :

- **Publique et optionnelle** — la route publique ignore un mauvais token ;
  l'optionnelle renvoie `{authenticated:false,user:null}`, accepte un token
  valide et rejette toujours un token malformé.
- **Vérification** — token absent avec le challenge exact, payload
  `sub`/rôles/scopes, ordre des rôles et scopes préservé, token expiré, formes
  malformées, mauvaise signature / émetteur / audience / algorithme.
- **Politiques** — correspondance exacte de rôle, correspondance exacte de
  scope, scope chaîne non découpé, sémantique ET de `/audit` (admin seul, sans
  scope, auditor seul, complet).
- **Séparation des statuts** — `403` sans `WWW-Authenticate`, `401` avec, token
  sans rôles ni scopes.
- **Claims** — jeu de clés exact, `issuedAt` / `expiresAt` numériques, claims
  expirés rejetés bien que lisibles.

## Commandes utiles

```bash
bun run token             # token membre
bun run token admin       # token admin avec reports:read
bun raiton routes         # liste les routes compilées
bun raiton doctor         # vérifie la configuration du projet
```

## Étapes suivantes

- [`05-middleware-guards`](../05-middleware-guards) — l'équivalent écrit à la
  main de cet exemple, sans JWT.
- [`07-auth-module`](../07-auth-module) — le module d'authentification packagé
  et ses flux de session.
