# 07 — Auth module

[English](./README.md) | **Français**

Intégration du module **`@raiton/auth`** : identité, sessions durables,
organisations multi-tenant et contrôle d'accès RBAC, montés par le pont de
package Raiton.

> Le module est consommé depuis **npmjs** (`@raiton/auth@^0.1.0`), comme tous
> les modules `@raiton/*`. Aucun chemin local (`file:`, `link:`, `workspace:`)
> n'est utilisé. Voir [`AGENTS.md`](../../../AGENTS.md).

- Framework : `raiton` `6.20.1-beta.42`
- Module : `@raiton/auth` `^0.1.0`, adaptateur mémoire
- Runtime : **Bun** (`>= 1.4`)
- Port : `5717`, préfixe global `/api`

## Préparer l'environnement

```bash
cp .env.example .env
bun install
bun run dev:auth-module
```

Serveur : **http://localhost:5717**, préfixe `/api`.

Le secret `AUTH_ACCESS_TOKEN_SECRET` (32 caractères minimum) signe les access
tokens du module. Sans lui, `AuthPlugin` refuse de démarrer.

## Ce qui est monté

`source/main.ts` ne monte aucun contrôleur du module à la main. Le
`package.json` de `@raiton/auth` déclare :

```json
"raiton": {
  "artifacts": "./source/artifacts.ts"
}
```

Le bridge Raiton découvre cet artefact et monte :

- `AuthPlugin` (idempotent) : noyau, vérificateurs `local`/`jwt`/`api-key`,
  événements et health-check ;
- les contrôleurs REST du module : `auth`, `organizations`, `access-control`,
  préférences, fédération et vie privée ;
- le scheduler de maintenance et les processeurs de files.

Les capacités actives sont déclarées dans `raiton-auth.config.json` :

```json
{
  "mode": "multi",
  "capabilities": ["identity", "organizations", "access-control"]
}
```

`foundation` est toujours incluse. Les capacités non activées (`preferences`,
`federation`, `privacy`) restent visibles à titre documentaire, mais leurs
routes refusent l'appel tant qu'elles ne sont pas ajoutées à la configuration.

## Contrat HTTP

### Routes du module

| Méthode | Chemin | Succès | Erreurs |
| --- | --- | --- | --- |
| `GET` | `/api/auth/health` | `200` `{status: "healthy", adapter: "memory", capabilities, checks}` | — |
| `POST` | `/api/auth/sign-up` | `200` utilisateur + organisation racine | `400 VALIDATION_ERROR` (mot de passe < 8), `409 AUTH_IDENTIFIER_CONFLICT` |
| `POST` | `/api/auth/sign-in` | `200` `{accessToken, refreshToken, sessionId, user, organizations}` | `401 AUTH_INVALID_CREDENTIALS` (compte inconnu **et** mot de passe erroné) |
| `POST` | `/api/auth/refresh` | `200` `{accessToken, refreshToken, sessionId}` tournés | `401 AUTH_REFRESH_REUSED` (rejeu), `401 AUTH_REFRESH_INVALID` (inconnu/révoqué) |
| `GET` | `/api/auth/me` | `200` profil courant | `401 UNAUTHENTICATED` + `www-authenticate: Bearer` |
| `GET` | `/api/auth/sessions` | `200` tableau, la session courante porte `current: true` | `401 UNAUTHENTICATED` |
| `POST` | `/api/auth/logout` | `200` `{success: true}` | `401 UNAUTHENTICATED` (session déjà révoquée) |
| `GET` | `/api/organizations/current` | `200` vue de l'organisation (`id`, `isFounder`, …) | `403 AUTH_TENANT_FORBIDDEN` |
| `GET` | `/api/organizations/current/members` | `200` membres paginés | `403 AUTH_TENANT_FORBIDDEN` / `AUTH_PERMISSION_DENIED` |
| `POST` | `/api/organizations/current/members` | `200` appartenance (`isFounder: false` pour un invité) | `AuthError` du module |
| `GET` | `/api/organizations/current/invitations` | `200` invitations en attente | `403` |
| `GET` | `/api/access-control/roles` | `200` rôles semés par organisation (`Admin`, `Manager`, `Editor`, …) | `403` |
| `GET` | `/api/access-control/me/permissions` | `200` permissions effectives | `403` |

### Routes applicatives

`source/controllers/workspace.controller.ts` compose les gardes du module sur les
routes métier de l'application.

| Méthode | Chemin | Gardes | Succès | Erreurs |
| --- | --- | --- | --- | --- |
| `GET` | `/api/workspace/context` | `@Authenticate("jwt")` + `@Tenant()` | `200` `{principal, tenant, scope, permissions}` | `403 AUTH_TENANT_FORBIDDEN` |
| `GET` | `/api/workspace/members` | `@Tenant()` + `@Can("member", "read")` | `200` `{organizationId, allowed: true, note}` | `403 AUTH_PERMISSION_DENIED` |
| `GET` | `/api/workspace/members/:memberId` | `@Tenant()` + `@Can("member", "read")` | `200` membre (`status`, `role`, `isFounder`, `joinedAt`) | `404 MEMBER_NOT_FOUND` |
| `DELETE` | `/api/workspace/members/:memberId` | `@Tenant()` + `@Can("member", "delete")` | `200` `{removed: true, memberId}` | `404 MEMBER_NOT_FOUND`, `403 AUTH_MEMBERSHIP_REQUIRED` |
| `POST` | `/api/workspace/invitations` | `@Tenant()` + `@Can("invitation", "create")` | `201` `{data: {invitationId, expiresAt}}`, idempotent par cible | `400 VALIDATION_ERROR` (cible vide) |
| `GET` | `/api/workspace/permissions/:domain/:action` | `@Tenant()` | `200` `{permission, allowed}` (ne lève jamais) | `403 AUTH_TENANT_FORBIDDEN` |
| `GET` | `/api/workspace/settings` | `@Tenant()` + `@Can("setting", "update")` | `200` `{userId, allowed: true, note}` | `403 AUTH_PERMISSION_DENIED` |

### Cas limites à connaître

| Situation | Réponse observée |
| --- | --- |
| Mauvais mot de passe vs compte inconnu | Même `401 AUTH_INVALID_CREDENTIALS` et même message : pas d'énumération de comptes |
| Mot de passe faible à l'inscription | `400 VALIDATION_ERROR`, `details: [{path: "password", code: "invalid_string", …}]`, aucun compte créé |
| Inscription en doublon | `409 AUTH_IDENTIFIER_CONFLICT`, le premier compte reste intact |
| Rejeu du refresh | La première rotation réussit ; rejouer le jeton consommé → `401 AUTH_REFRESH_REUSED` ; le jeton tourné devient `AUTH_REFRESH_INVALID` (révocation de la famille) |
| Logout puis réutilisation | `200 {success: true}`, puis `401 UNAUTHENTICATED` sur `/me` (fail closed) et sur un second logout |
| Rôle `Editor` sur `setting:update` | `403 AUTH_PERMISSION_DENIED`, `details: {permission: "setting:update"}` |
| Membre retiré, route avec `@Can` | `403 AUTH_PERMISSION_DENIED`, `details: {permission: "member:read"}` (la garde passe avant la vérification d'appartenance) |
| Membre retiré, route sans `@Can` | `403 AUTH_TENANT_FORBIDDEN` |
| Double suppression / membre inconnu | `404 MEMBER_NOT_FOUND` (`errorCode`), car `listMembers` conserve les lignes `status: "removed"` et le handler n'accepte que les appartenances actives |
| Suppression du fondateur | `403 AUTH_MEMBERSHIP_REQUIRED` (invariant du module, relayé en `HttpException`) |
| Route inconnue / mauvaise méthode | `404 NOT_FOUND` / `405 METHOD_NOT_ALLOWED` avec `allowed: ["POST"]` pour `GET /api/auth/sign-in` |

Les échecs du module conservent le `code` et le statut du module. L'application
les enveloppe dans le format d'erreur de l'exemple, si bien qu'un client peut
lire `code` (module) ou `errorCode` (`HttpException`) avec la même valeur :

```json
{
  "message": "Permission refusée.",
  "statusCode": 403,
  "errorCode": "AUTH_PERMISSION_DENIED",
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "AUTH_PERMISSION_DENIED",
  "docsUrl": "https://github.com/protorians/raiton/blob/main/docs/user-guide/security.md",
  "hint": "Run `raiton explain <requestId>` to inspect the failing step.",
  "requestId": "mxav79oy-a-sah5e41b",
  "details": {"permission": "member:read"}
}
```

## Parcours de démonstration

```bash
EMAIL="ada-$(date +%s)@example.com"
BASE=http://localhost:5717/api

# 1. Inscription (crée l'organisation racine en mode multi)
curl -s -X POST $BASE/auth/sign-up \
  -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"Password1\"}"

# 2. Connexion : lire accessToken / refreshToken / organizations[0].id
curl -s -X POST $BASE/auth/sign-in \
  -H 'content-type: application/json' \
  -d "{\"identifier\":\"$EMAIL\",\"password\":\"Password1\"}"

TOKEN="…"          # accessToken renvoyé par sign-in
REFRESH="…"        # refreshToken renvoyé par sign-in
ORG="…"            # organizations[0].id

# 3. Profil et sessions durables
curl -s -H "authorization: Bearer $TOKEN" $BASE/auth/me
curl -s -H "authorization: Bearer $TOKEN" $BASE/auth/sessions

# 4. Organisation courante et permissions RBAC
curl -s -H "authorization: Bearer $TOKEN" $BASE/organizations/current
curl -s -H "authorization: Bearer $TOKEN" $BASE/access-control/me/permissions

# 5. Contrôleur applicatif qui réutilise les gardes du module
curl -s -H "authorization: Bearer $TOKEN" $BASE/workspace/context
curl -s -H "authorization: Bearer $TOKEN" $BASE/workspace/members

# 6. Introspecter une permission sans lever d'erreur
curl -s -H "authorization: Bearer $TOKEN" $BASE/workspace/permissions/setting/update
# → {"permission":"setting:update","allowed":true}

# 7. Tourner le refresh token, puis rejouer le jeton consommé
curl -s -X POST $BASE/auth/refresh \
  -H 'content-type: application/json' -d "{\"refreshToken\":\"$REFRESH\"}"
# → 200 avec un nouveau refreshToken
curl -s -X POST $BASE/auth/refresh \
  -H 'content-type: application/json' -d "{\"refreshToken\":\"$REFRESH\"}"
# → 401 {"code":"AUTH_REFRESH_REUSED", …}

# 8. Inviter (deux fois) et lister les invitations en attente
curl -s -X POST $BASE/workspace/invitations \
  -H "authorization: Bearer $TOKEN" -H "x-organization-id: $ORG" \
  -H 'content-type: application/json' -d '{"target":"invite@example.com"}'
curl -s -H "authorization: Bearer $TOKEN" -H "x-organization-id: $ORG" \
  $BASE/organizations/current/invitations
```

Un `x-organization-id` inconnu (ou dont l'utilisateur n'est pas membre) renvoie
`403 AUTH_TENANT_FORBIDDEN`. Le tenant est toujours revérifié côté serveur.

## Contrôleur applicatif

`source/controllers/workspace.controller.ts` montre la composition attendue :
l'application garde ses routes métier et réutilise les briques du module.

```ts
@Controllable("/workspace")
@Authenticate("jwt")
export class WorkspaceController {
  @Get("/context")
  @Tenant()
  context(@AuthContext() auth: BusinessAuthContext | null, @TenantContext() tenant: any) { … }

  @Get("/members")
  @Tenant()
  @Can("member", "read")
  members(@AuthContext() auth: BusinessAuthContext | null) { … }

  @Delete("/members/:memberId")
  @Tenant()
  @Can("member", "delete")
  async removeMember(@AuthContext() auth: BusinessAuthContext | null, @Param("memberId") memberId: string) { … }
}
```

- `@Tenant()` vérifie l'appartenance et attache `context.state.authContext` ;
- `@Can(domain, action)` applique une permission RBAC et renvoie `403` sinon ;
- `@AuthContext()` et `@TenantContext()` injectent les vues vérifiées ;
- `isAuthError(error)` permet de relayer une `AuthError` du module en
  `HttpException`, pour que les invariants fondateur / dernier administrateur
  conservent à la fois le `code` du module et l'enveloppe de l'application.

## Ce que montre cet exemple

| Fichier | Rôle |
| --- | --- |
| `source/main.ts` | Démarre l'`Application` ; ne monte aucun contrôleur du module à la main, seulement le plugin OpenAPI hors production |
| `source/controllers/workspace.controller.ts` | Contrôleur applicatif : `/context`, `/members`, `/members/:memberId` (lecture + suppression), `/invitations`, `/permissions/:domain/:action`, `/settings` ; `readText` nettoie la cible d'invitation |
| `raiton-auth.config.json` | `mode: "multi"` et les capacités actives lues par le plugin |
| `raiton.config.ts` | Port `5717`, préfixe `/api`, `auth.strategies.jwt.verify: "auth.jwt.verify"`, `validation.responses: "auto"` |
| `main.console.ts` | `defineCli({packages: ["@raiton/auth"]})` : expose `bun raiton auth …` |
| `tests/auth-module.test.ts` | 18 tests d'intégration via `Application.handle` et un `MockReply` |
| `.env.example` | `AUTH_ACCESS_TOKEN_SECRET`, `PORT` |

## CLI du module

`main.console.ts` déclare le package pour le harvester Raiton :

```ts
export default defineCli({
  packages: ["@raiton/auth"],
})
```

```bash
bun raiton auth capabilities list
bun raiton auth capabilities select --apply
bun raiton auth doctor
bun raiton auth org list
```

Avec l'adaptateur mémoire, `auth doctor` renvoie `degraded` : les vérifications
runtime passent, mais aucun manifeste de persistance n'existe et les files
restent désactivées (`fallback: "sync"`). C'est attendu pour un exemple.

## Adaptateur de persistance

L'exemple utilise `MemoryAuthAdapter` : aucune base n'est nécessaire, mais les
données sont perdues au redémarrage. En production, générez un adaptateur ORM :

```bash
bun raiton auth init --orm drizzle --dialect postgres --with-persistence
bun raiton auth generate adapter
```

puis exposez l'adaptateur via `auth.adapter`, `setAuthAdapter()` ou le provider
ORM détecté par le plugin.

## Tests

```bash
bun run test:auth-module
```

Les tests créent un noyau mémoire, enregistrent les vérificateurs du module dans
`AuthManager`, compilent `AuthController`, `OrganizationController`,
`AccessControlController` et le contrôleur `workspace`, puis vérifient :

| Test | Ce qu'il fige |
| --- | --- |
| Health-check public | `status`, `adapter`, `capabilities` et `checks` exacts |
| Jeton absent | `401 UNAUTHENTICATED` + `www-authenticate: Bearer` |
| Inscription / connexion / profil | `email`, une session durable avec `current: true` |
| Organisation courante et contexte tenant | `id`, `isFounder`, rôles du principal, permissions |
| RBAC du fondateur | `member:read` et `setting:update` autorisés |
| Tenant étranger | `403 AUTH_TENANT_FORBIDDEN` |
| Access token invalide | `401 UNAUTHENTICATED` |
| Membre unique | charge utile du membre, `404 MEMBER_NOT_FOUND` |
| Invitation idempotente | même `invitationId`, une seule invitation en attente, `400 VALIDATION_ERROR` |
| Introspection de permission | `{permission, allowed: true|false}` sans erreur |
| Erreurs d'identifiants | `401 AUTH_INVALID_CREDENTIALS` identique pour mot de passe erroné et compte inconnu |
| Contrat d'inscription | `400` avec `details` exacts, aucun compte créé |
| Identifiant en doublon | `409 AUTH_IDENTIFIER_CONFLICT`, le compte d'origine fonctionne toujours |
| Rotation du refresh | nouveaux jetons, `AUTH_REFRESH_REUSED`, puis `AUTH_REFRESH_INVALID`, `/me` `401` |
| Logout | `200 {success: true}`, puis `401` sur `/me` et sur un second logout |
| Permission absente | `403` avec `details.permission`, introspection `false`, rôle tenant `Editor` |
| Retrait d'un membre | `200 {removed, memberId}`, `403 AUTH_PERMISSION_DENIED` / `AUTH_TENANT_FORBIDDEN` après retrait, `404` à la seconde suppression, fondateur `403 AUTH_MEMBERSHIP_REQUIRED` |
| Enveloppes du framework | `404 NOT_FOUND`, `405 METHOD_NOT_ALLOWED` avec `allowed` |

## Build de production

`bun raiton build` s'appuie sur **esbuild**, qui n'applique pas
`experimentalDecorators` aux fichiers TypeScript résolus dans `node_modules`.
Si le paquet npm expose du TypeScript, le build échoue avec
`Parameter decorators only work when experimental decorators are enabled`.

Utilisez `dev` et `test` (Bun transpile le TypeScript du module à l'exécution)
tant que le paquet npm n'expose pas de JavaScript compilé (ou que Raiton ne
transmet pas `tsconfigRaw` à esbuild). C'est le seul point bloquant identifié
pour `raiton build`.

## Dépannage

| Symptôme | Cause | Correctif |
| --- | --- | --- |
| `AuthPlugin` ne démarre pas | `AUTH_ACCESS_TOKEN_SECRET` absent ou < 32 caractères | `cp .env.example .env`, renseigner le secret |
| `403 AUTH_TENANT_FORBIDDEN` | `x-organization-id` inconnu ou appartenance absente | utiliser `organizations[0].id` renvoyé par sign-in |
| `403 AUTH_PERMISSION_DENIED` | Le rôle n'a pas la permission | inspecter `/api/access-control/me/permissions` |
| `401 UNAUTHENTICATED` après un refresh | L'ancien access token appartenait à la session révoquée | utiliser l'`accessToken` renvoyé par `/refresh` |
| `raiton build` échoue sur les décorateurs | esbuild + TypeScript dans `node_modules` | utiliser `dev`/`test` (voir ci-dessus) |

## Étapes suivantes

- [`08-websockets`](../08-websockets) : canaux temps réel et handlers socket.
- [`09-events`](../09-events) : contrats d'événements versionnés et abonnés.
- [`10-scheduler`](../10-scheduler) : cron, intervalles et tâches nommées.
