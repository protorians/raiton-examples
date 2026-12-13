# 31 — Studio

[English](./README.md) | **Français**

`@raiton/studio` est le back-office et la console de développement piloté par
les contrats d'une application Raiton : CRUD généré, explorateur de données,
inspecteurs de files et d'événements, playground, console d'agents et seeds.
Studio s'embarque dans l'application hôte, monte sous un `basePath` same-origin
configurable (`/studio` par défaut) et délègue chaque action au module hôte.

Cet exemple monte le noyau Studio, l'expose via l'API de l'application et
démontre les invariants de la fondation `0.1.0` : configuration fail-closed,
capacités activables, événements typés `StudioAction`, piste d'audit et CLI
`raiton studio`.

- Package : `@raiton/studio` `^0.1.0`
- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5731`, préfixe global `/api`
- Aperçu de l'UI Studio : `http://127.0.0.1:5732/studio`

## Lancer

```bash
# Depuis ce dossier (examples/31-studio)
bun install
bun run dev
# http://localhost:5731/api/studio/health
```

Depuis la racine du dépôt, utilisez le wrapper `dev:studio` :

```bash
bun run dev:studio
```

`5731` est le port par défaut. Si un autre processus l'occupe déjà, surchargez-le
sans modifier la configuration :

```bash
PORT=5733 bun run dev
```

Puis prévisualiser la SPA Studio construite :

```bash
bun run studio:serve
# http://127.0.0.1:5732/studio
```

Le package publié embarque son UI React dans `dist/ui`. L'exemple pointe
`studio.assets.directory` vers `node_modules/@raiton/studio/dist/ui` : le
`kernel.health()` est donc vert sans reconstruire la SPA. Si les assets
manquent, la santé passe à `degraded` et `serve` renvoie une page `503`
actionnable au lieu d'un écran vide.

> Le serveur de prévisualisation a son propre port. `bun raiton studio serve`
> seul utilise le défaut de la CLI (`5711`) ; `bun run studio:serve` passe
> `--port 5732`. Ouvrez toujours l'URL affichée au démarrage.
>
> Si `serve` répond `503`, lancez `bun raiton studio doctor --json` : le
> `assets.directory` configuré ne contient pas d'`index.html`. `bun run build:ui`
> n'existe que dans le dépôt du package `@raiton/studio` ; une installation
> normale livre déjà `dist/ui`. Pointez donc `raiton-studio.config.json` vers
> `node_modules/@raiton/studio/dist/ui` (comme cet exemple) au lieu de lancer un
> build depuis l'exemple.

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/studio/health` | Rapport du noyau, checks et liens vers l'UI |
| `GET` | `/api/studio/capabilities` | Capacités actives et leurs prérequis |
| `GET` | `/api/studio/config` | Résumé sûr de configuration (sans token ni secret) |
| `GET` | `/api/studio/actions` | Piste d'audit, filtrable par `?tenantId=` |
| `POST` | `/api/studio/actions` | Action soumise aux capacités, événement `StudioAction` et preuve d'audit |

```bash
curl http://localhost:5731/api/studio/health
curl http://localhost:5731/api/studio/capabilities

curl -X POST http://localhost:5731/api/studio/actions \
  -H 'content-type: application/json' \
  -d '{
    "action": "orders.replay",
    "resource": "order_42",
    "capability": "playground",
    "actorId": "ada",
    "tenantId": "acme",
    "correlationId": "corr-1"
  }'
```

L'action acceptée renvoie la preuve d'audit et émet `StudioAction` avec le même
identifiant de corrélation :

```json
{
  "decision": "allowed",
  "capability": "playground",
  "audit": {
    "id": "…",
    "action": "orders.replay",
    "resource": "order_42",
    "capability": "playground",
    "decision": "allowed",
    "actorId": "ada",
    "tenantId": "acme",
    "correlationId": "corr-1",
    "occurredAt": "…"
  }
}
```

## Activation des capacités

L'exemple active `crud`, `data-explorer`, `inspectors`, `playground` et
`seeds` ; `agent-console`, `pipelines`, `debug-tools`, `observability`,
`database` et `hub` restent désactivées.

| Requête | Statut | Code stable |
| --- | ---: | --- |
| `POST` avec `capability: "agent-console"` | `403` | `STUDIO_CAPABILITY_DISABLED` |
| `POST` avec une capacité inconnue | `422` | `STUDIO_CAPABILITY_UNKNOWN` |
| `POST` sans `action` non vide | `422` | `STUDIO_ACTION_INVALID` |
| `POST /api/studio/health` | `405` | `METHOD_NOT_ALLOWED` |

Une capacité désactivée ne monte rien et n'émet rien. Le refus intervient avant
l'entrée d'audit et l'événement, comme sur les routes de Studio : le contrat est
fail-closed.

## Configuration

`raiton.config.ts` configure le plugin embarqué :

```ts
studio: {
  enabled: true,
  basePath: "/studio",
  auth: {mode: "bearer"},
  capabilities: {
    crud: true,
    dataExplorer: true,
    inspectors: true,
    playground: true,
    agentConsole: false,
    seeds: true,
    // les capacités planifiées restent à false
  },
  ui: {defaultLocale: "en", locales: ["en", "fr"]},
  assets: {directory: "./node_modules/@raiton/studio/dist/ui"},
}
```

`raiton-studio.config.json` est le fichier écrit par `raiton studio init` et lu
par la CLI (`doctor`, `capabilities`, `serve`). Il pointe vers le même
`basePath`, les mêmes capacités et la même UI construite.

Précédence et validation :

1. les valeurs par défaut ;
2. `raiton-studio.config.json` (CLI) ou `studio` dans `raiton.config.ts`
   (plugin) ;
3. les surcharges d'environnement (`STUDIO_ENABLED`, `STUDIO_BASE_PATH`,
   `STUDIO_CAPABILITIES`).

Une capacité inconnue, une dépendance manquante (`data-explorer`, `inspectors`,
`playground` et `seeds` dépendent de `crud`) ou un `basePath` invalide lève une
`StudioError` stable avant que l'application ne serve du trafic. Studio est
désactivé par défaut en production (`NODE_ENV=production`).

## CLI

```bash
bun raiton studio capabilities --json
bun raiton studio doctor --json
bun raiton studio init --base-path /admin --capabilities crud,inspectors --dry-run
bun raiton studio serve --port 5732
```

Les codes de sortie sont stables : `0` succès, `1` usage/refus, `2` échec de
configuration ou d'exécution. La sortie JSON ne contient jamais de token ni de
chaîne de connexion.

## Plugin et artefacts

`main.ts` n'enregistre rien : `@raiton/studio` déclare
`package.json#raiton.artifacts`, donc le pont de package découvre `StudioPlugin`
et le thread le monte avant l'ouverture du serveur. `raiton.config.ts` garde
`artifacts.packages: true` avec `packageAllowlist: ["@raiton/studio"]` pour
borner la découverte à ce Bolt. Le plugin est idempotent : un
`app.register(StudioPlugin)` explicite — utilisé par les tests pour l'isolation —
ne peut pas le monter deux fois.

Le plugin :

1. lit le bloc `studio` de la configuration du projet ;
2. résout et valide la configuration ;
3. crée un `StudioKernel` et l'installe dans `StudioRuntime` ;
4. publie `StudioStarted` sur le hook `onStart`.

## Tests

```bash
bun test
```

La suite couvre :

- les défauts de configuration, la normalisation du `basePath`, les surcharges
  d'environnement, les dépendances de capacités fail-closed et les
  allers-retours de configuration ;
- la santé du noyau dans les états `healthy`, `degraded` et `unhealthy` ;
- la découverte par le pont de package : `BridgeLoader` trouve `@raiton/studio`
  et monte `StudioPlugin` sans `app.register` ;
- les routes de santé, de capacités, de configuration et d'action via
  `Application.handle` ;
- l'émission de `StudioAction`, la preuve d'audit, le filtrage par tenant et le
  refus d'une capacité désactivée ;
- le service CLI (`doctor`, `capabilities`, `init`, dry-run et codes de sortie).

Aucun identifiant réel, aucune base de données et aucun modèle ne sont utilisés.
L'authentification appartient à l'application hôte : les tokens bearer sont
émis par `@raiton/auth`, jamais stockés par Studio.

## Notes

- Cet exemple exige `@raiton/studio@^0.1.0` dans le registre. Si votre registre
  n'expose pas encore `0.1.0`, publiez-le ou pointez la plage vers une
  prerelease publiée, puis lancez `bun install`.
- Studio est same-origin uniquement : pas de CORS, pas d'iframe, CSP stricte et
  `basePath` configurable.
- Une capacité désactivée ne coûte rien à l'exécution : elle ne monte ni route,
  ni table, ni commande, ni outil MCP, ni vue d'UI.
- Voir le [README du package](https://github.com/protorians/raiton-studio) pour
  la feuille de route complète des capacités. `pipelines`, `debug-tools`,
  `observability`, `database` et `hub` sont planifiées.
