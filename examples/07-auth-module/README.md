# 07 — Auth module

Intégration du module **`@raiton/auth`** : identité, sessions durables,
organisations multi-tenant et contrôle d'accès RBAC, montés par le pont de
package Raiton.

> Le module est consommé **en local** (`file:` vers le dépôt voisin
> `raiton-auth`) pour tester et corriger avant publication npm. Voir la note de
> bascule vers npm à la fin.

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

`source/main.ts` ne monte aucun contrôleur du module. Le `package.json` de
`@raiton/auth` déclare :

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

## Routes principales

| Méthode | Chemin | Politique |
| --- | --- | --- |
| `GET` | `/api/auth/health` | Publique |
| `POST` | `/api/auth/sign-up` | Publique |
| `POST` | `/api/auth/sign-in` | Publique |
| `POST` | `/api/auth/refresh` | Publique |
| `GET` | `/api/auth/me` | JWT |
| `GET` | `/api/auth/sessions` | JWT |
| `POST` | `/api/auth/logout` | JWT |
| `GET` | `/api/organizations` | JWT |
| `GET` | `/api/organizations/current` | JWT + `@Tenant()` |
| `GET` | `/api/organizations/current/members` | JWT + `@Tenant()` + `@Can("member", "read")` |
| `GET` | `/api/access-control/me/permissions` | JWT + `@Tenant()` |
| `GET` | `/api/workspace/context` | JWT + `@Tenant()` (contrôleur applicatif) |
| `GET` | `/api/workspace/members` | JWT + `@Tenant()` + `@Can("member", "read")` |
| `GET` | `/api/workspace/settings` | JWT + `@Tenant()` + `@Can("setting", "update")` |

Le préfixe `/api` et le port sont déclarés dans `raiton.config.ts`.

## Parcours de démonstration

```bash
EMAIL="ada-$(date +%s)@example.com"

# 1. Inscription (crée l'organisation racine en mode multi)
curl -X POST http://localhost:5717/api/auth/sign-up \
  -H 'content-type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"Password1\"}"

# 2. Connexion : récupérer accessToken et refreshToken
curl -X POST http://localhost:5717/api/auth/sign-in \
  -H 'content-type: application/json' \
  -d "{\"identifier\":\"$EMAIL\",\"password\":\"Password1\"}"

TOKEN="…"   # accessToken renvoyé par sign-in

# 3. Profil et sessions durables
curl -H "authorization: Bearer $TOKEN" http://localhost:5717/api/auth/me
curl -H "authorization: Bearer $TOKEN" http://localhost:5717/api/auth/sessions

# 4. Organisation courante et permissions RBAC
curl -H "authorization: Bearer $TOKEN" http://localhost:5717/api/organizations/current
curl -H "authorization: Bearer $TOKEN" http://localhost:5717/api/access-control/me/permissions

# 5. Contrôleur applicatif qui réutilise les gardes du module
curl -H "authorization: Bearer $TOKEN" http://localhost:5717/api/workspace/context
curl -H "authorization: Bearer $TOKEN" http://localhost:5717/api/workspace/members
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
}
```

- `@Tenant()` vérifie l'appartenance et attache `context.state.authContext` ;
- `@Can(domain, action)` applique une permission RBAC et renvoie `403` sinon ;
- `@AuthContext()` et `@TenantContext()` injectent les vues vérifiées.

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
`AuthManager`, compilent `AuthController`, `OrganizationController` et le
contrôleur `workspace`, puis vérifient : health public, `401` sans jeton,
inscription/connexion, profil, sessions, organisation courante, contexte tenant,
permissions RBAC, refus d'un tenant étranger et jeton invalide.

## Build de production

`bun raiton build` s'appuie sur **esbuild**, qui n'applique pas
`experimentalDecorators` aux fichiers TypeScript résolus dans `node_modules`.
Tant que le module local est consommé en TS via `file:`, le build échoue avec
`Parameter decorators only work when experimental decorators are enabled`.

En attendant la version npm, utilisez `dev` et `test` (Bun transpile le
TypeScript du module à l'exécution). Le paquet npm devra exposer du JavaScript
compilé (ou Raiton devra transmettre `tsconfigRaw` à esbuild) pour que
`raiton build` fonctionne. C'est le seul point bloquant identifié pour la
publication.

## Basculer vers npm

Quand `@raiton/auth` est publié, remplacez dans `examples/07-auth-module/package.json` :

```json
"@raiton/auth": "file:/Users/iancarter/WebstormProjects/raiton-modules/raiton-auth"
```

par :

```json
"@raiton/auth": "^0.1.0"
```

puis `bun install`. Le reste de l'exemple (config, bridge, contrôleur) ne change
pas.
