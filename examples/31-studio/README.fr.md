# 31 — Studio

[English](./README.md) | **Français**

`@raiton/studio` est le back-office et la console de développement piloté par
les contrats d'une application Raiton : CRUD généré, explorateur de données,
inspecteurs de files et d'événements, playground, console d'agents, seeds,
pipelines, outils de debug, observabilité, base de données projet, hub
multi-projets et cartographie d'architecture déterministe.

Cet exemple branche la **surface Studio complète** dans une application Bun et
précharge un jeu de données réaliste pour chacune des douze capacités. La SPA et
son API REST/GraphQL/MCP sont montées sous `/studio` ; l'application hôte expose
aussi un contrôleur compact `/api/studio/*` pour l'inspection HTTP directe.

- Package : `@raiton/studio` `^0.5.0`
- Framework : `raiton` `6.23.2-beta.51`
- Runtime : **Bun** (`>= 1.4`)
- Port hôte : `5731`, préfixe global `/api`
- Console embarquée : `http://127.0.0.1:5731/studio`
- Console autonome : `http://127.0.0.1:5732/studio`

## Lancer

```bash
# Depuis ce dossier (examples/31-studio)
bun install
bun run dev
# ouvrir http://localhost:5731/studio
```

Depuis la racine du dépôt, utilisez le wrapper `dev:studio` :

```bash
bun run dev:studio
```

`5731` est le port par défaut. Si un autre processus l'occupe déjà, surchargez-le
sans modifier la configuration :

```bash
PORT=5755 bun run dev
```

Lancez Studio seul, avec le même jeu de données, si vous n'avez besoin que de la
console :

```bash
bun run studio:serve
# http://127.0.0.1:5732/studio
```

Le package publié embarque sa SPA React dans `dist/ui`. Les deux points d'entrée
pointent `studio.assets.directory` vers `node_modules/@raiton/studio/dist/ui` :
le `kernel.health()` est donc vert sans reconstruire la SPA.

## Jeu de données de démonstration

Chaque capacité reçoit des données déterministes et non sensibles. Toutes les
valeurs sont générées à partir d'index ; aucun client, paiement ou identifiant
réel n'est stocké.

| Capacité | Données de démonstration |
| --- | --- |
| `crud` | 7 ressources — `commerce.orders` (72), `commerce.customers` (36), `commerce.products` (28), `billing.invoices` (48), `support.tickets` (42), `iam.users` (20, champs sensibles), `observability.audit_logs` (32, lecture seule) |
| `data-explorer` | 6 vues enregistrées (partagées/privées, filtrées par tenant), filtres, tris, pagination et export sur chaque ressource modifiable |
| `inspectors` | 6 files (`orders`, `emails`, `payments`, `webhooks`, `search-index`, `reports`), 42 jobs dans tous les statuts, 32 événements avec état d'outbox, jobs en échec/DLQ rejouables |
| `playground` | 14 exécutions historiques en `command`, `query`, `route` et `mcp`, dont des cas succès, erreur et timeout |
| `agent-console` | 10 exécutions `completed`, `failed`, `running` et `awaiting-approval`, avec outils, timelines, coûts et approbations |
| `seeds` | 4 packs (`commerce-demo`, `support-demo`, `analytics-demo`, `production-baseline`) avec garde d'environnement, dry-run et une exécution enregistrée |
| `pipelines` | 10 routes avec middleware, guards, validation, cache, événements, jobs et schémas d'entrée/sortie ; graphe, timelines, plugins, écosystème et diff de manifest |
| `debug-tools` | 22 traces de requêtes (2xx/4xx/5xx, rejouables et confirmées), 40 lignes de logs masqués, explain et replay |
| `observability` | 30 fenêtres de métriques sur 15 minutes, p50/p95/p99 par route, snapshot de stockage et statistiques process |
| `database` | 9 tables (`users`, `customers`, `orders`, `order_items`, `products`, `invoices`, `payments`, `audit_logs`, `events`), lignes réalistes, index, clés étrangères, masquage et écritures gardées |
| `hub` | 4 projets catalogués (sain, dégradé, injoignable), résolus via un faux fetch déterministe : aucun réseau requis |
| `architecture` | Scan des sources de l'exemple et manifest live enrichi (routes, plugins, injection, événements, files, hooks, ressources) |

L'adaptateur de base de données projet est en mémoire et gère de simples
`SELECT`, `INSERT`, `UPDATE ... WHERE` et `DELETE ... WHERE`. Les écritures
passent tout de même par le garde SQL de Studio, le scope `studio:db:write`, le
drapeau de confirmation et la liste blanche d'environnements.

## Acteurs de démonstration

L'authentification est déléguée à Studio. Le workspace enregistre trois tokens
de démonstration et conserve le bypass loopback de développement pour la SPA
locale. Ces tokens sont des placeholders explicites, pas des secrets.

| Acteur | Token | Tenant | Scopes |
| --- | --- | --- | --- |
| Loopback (UI par défaut) | aucun | aucun | tous les scopes Studio (localhost uniquement) |
| Ada — admin de démonstration | `studio-demo-token` | tous les tenants | tous les scopes Studio |
| Grace — opératrice Acme | `studio-acme-token` | `acme` | read, query, inspect, playground, replay, seed, db:read |
| Linus — lecteur Globex | `studio-globex-token` | `globex` | read, query, inspect |

```bash
curl -H 'Authorization: Bearer studio-acme-token' \
  http://localhost:5731/studio/api/resources/commerce/orders/items?limit=3
```

L'opératrice Acme ne voit que les lignes `acme` et reçoit `403` sur les
écritures de base de données. Le lecteur Globex reçoit `403` sur le playground.
Le bypass loopback est refusé hors de localhost et interdit en production.

## Surfaces à explorer

Ouvrez `http://localhost:5731/studio` pour la SPA. Chaque vue est alimentée par
le jeu de données ci-dessus : ressources, explorateur de données, vues
enregistrées, files/jobs/événements, historique du playground, exécutions
d'agents, seeds, pipelines, journal de debug, observabilité, base de données,
hub, diagnostics et carte d'architecture.

Appels API représentatifs (les mêmes endpoints que la SPA) :

```bash
# Santé, session, ressources et page filtrée
curl http://localhost:5731/studio/api/health
curl http://localhost:5731/studio/api/session
curl http://localhost:5731/studio/api/resources
curl 'http://localhost:5731/studio/api/resources/commerce/orders/items?limit=5&sort=total:desc'

# Inspecteurs, playground, agents et pipelines
curl http://localhost:5731/studio/api/inspectors/queues
curl http://localhost:5731/studio/api/inspectors/queues/orders/jobs
curl http://localhost:5731/studio/api/playground/runs
curl http://localhost:5731/studio/api/agents/runs
curl http://localhost:5731/studio/api/pipelines/graph

# Debug, observabilité, base de données, seeds, hub et architecture
curl http://localhost:5731/studio/api/debug/requests
curl http://localhost:5731/studio/api/observability/summary
curl http://localhost:5731/studio/api/database/schema
curl http://localhost:5731/studio/api/seeds
curl http://localhost:5731/studio/api/hub/projects
curl http://localhost:5731/studio/api/architecture/summary

# Exécuter une action, une écriture gardée et un seed en dry-run
curl -X POST http://localhost:5731/studio/api/playground/run \
  -H 'content-type: application/json' \
  -d '{"kind":"query","target":"commerce.orders.list","input":{"limit":3}}'

curl -X POST http://localhost:5731/studio/api/database/query \
  -H 'content-type: application/json' \
  -d '{"sql":"UPDATE orders SET status = '\''refunded'\'' WHERE id = '\''order_0001'\''","confirmation":true}'

curl -X POST http://localhost:5731/studio/api/seeds/commerce-demo/apply \
  -H 'content-type: application/json' \
  -d '{"dryRun":true}'

# Pont MCP et surface GraphQL optionnelle
curl http://localhost:5731/studio/api/mcp/tools
curl -X POST http://localhost:5731/studio/api/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"{ resources }"}'
```

Le contrôleur côté hôte reste disponible sous `/api/studio/*` :

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/studio/health` | Rapport du noyau, checks et liens vers l'UI |
| `GET` | `/api/studio/capabilities` | Capacités actives et prérequis |
| `GET` | `/api/studio/config` | Résumé sûr de configuration (sans token ni secret) |
| `GET` | `/api/studio/actions` | Piste d'audit, filtrable par `?tenantId=` |
| `POST` | `/api/studio/actions` | Action soumise aux capacités, événement `StudioAction` et preuve d'audit |

## Configuration

Deux fichiers décrivent la même configuration :

- `raiton.config.ts` — le bloc plugin embarqué lu par `StudioPlugin` et par le
  plugin workspace lorsque RaitonConfig est synchronisé ;
- `raiton-studio.config.json` — le fichier versionnable lu par la CLI (`doctor`,
  `capabilities`, `serve`) et par le point d'entrée autonome.

Les deux activent les douze capacités, cinq locales d'UI (`en`, `zh-CN`, `hi`,
`es`, `fr`), un scrape d'observabilité toutes les 5 secondes avec 15 minutes
d'historique, les assets UI du package et les écritures de base de données
réservées au développement :

```ts
studio: {
  enabled: true,
  basePath: "/studio",
  auth: {mode: "loopback"},
  capabilities: {crud: true, dataExplorer: true, /* … les douze … */},
  database: {
    source: "project-orm",
    readOnly: false,
    allowWrite: true,
    maxRows: 1_000,
    timeoutMs: 5_000,
  },
  ui: {defaultLocale: "en", locales: ["en", "zh-CN", "hi", "es", "fr"]},
  assets: {directory: "./node_modules/@raiton/studio/dist/ui"},
}
```

Précédence et validation :

1. les valeurs par défaut ;
2. `raiton-studio.config.json` (CLI/autonome) ou `studio` dans
   `raiton.config.ts` (plugin) ;
3. les surcharges d'environnement (`STUDIO_ENABLED`, `STUDIO_BASE_PATH`,
   `STUDIO_CAPABILITIES`, `STUDIO_AUTH_MODE`).

Une capacité inconnue, une dépendance manquante, un `basePath` invalide ou un
bypass loopback en production lève une `StudioError` stable avant que le trafic
ne soit servi. Les écritures de base de données sont activées **pour cette
démonstration uniquement** et exigent toujours le scope `studio:db:write`,
`confirmation: true` et un environnement development/test.

## Plugin et artefacts

`main.ts` n'enregistre rien. Deux chemins de découverte coopèrent :

1. le pont de package lit `package.json#raiton.artifacts` de
   `@raiton/studio`, découvre `StudioPlugin` et le monte
   (`artifacts.packages: true`, `packageAllowlist: ["@raiton/studio"]`) ;
2. le scan local par suffixe découvre
   `source/studio/studio-workspace.plugin.ts` et monte
   `StudioWorkspacePlugin`.

`StudioWorkspacePlugin` construit le `StudioKernel` enrichi, sert le fetch
handler complet de Studio (API + SPA) sur `studio.basePath` jusqu'à huit
segments de profondeur, et réinstalle le kernel workspace sur le hook `onStart`
pour que le kernel de `StudioPlugin` ne remplace jamais celui qui porte les
données. Les deux plugins sont idempotents.

`source/studio/workspace.ts` est le point unique d'assemblage du jeu de données :
dépôts, vues enregistrées, historique playground, inspecteurs, agents, journal
de debug, métriques, base de données, seeds, pipelines, manifest, diagnostics et
hub.

## CLI

```bash
bun raiton studio capabilities --json
bun raiton studio doctor --json
bun raiton studio init --base-path /admin --capabilities crud,inspectors --dry-run
bun raiton studio seed --pack commerce-demo --dry-run --confirm
bun raiton studio hub --json
bun raiton studio map --format json --out .raiton/architecture-map.json
bun raiton studio serve --port 5732
bun run studio:serve        # workspace autonome enrichi sur 5732
```

`studio.seeds.json` reprend les quatre packs du workspace pour que la commande
CLI `seed` dispose des mêmes données. `map` scanne cet exemple et écrit le
graphe d'architecture déterministe ; `hub` lit `studio.projects.json`. Les mêmes
commandes sont disponibles en scripts de package :

```bash
bun run studio:doctor
bun run studio:seed
bun run studio:map
bun run studio:hub
```

Les codes de sortie sont stables : `0` succès, `1` usage/refus, `2` échec de
configuration ou d'exécution. La sortie JSON ne contient jamais de token ni de
chaîne de connexion.

## Tests

```bash
bun test
bun run typecheck
```

La suite couvre :

- les défauts de configuration, la normalisation du `basePath`, les surcharges
  d'environnement, les dépendances de capacités fail-closed et les allers-retours
  de configuration ;
- la santé du noyau dans les états `healthy`, `degraded` et `unhealthy` ;
- la découverte par le pont de package de `StudioPlugin` sans `app.register` ;
- le workspace enrichi : chaque ressource, vues enregistrées, historique du
  playground, files/jobs/événements, exécutions d'agents, traces de debug,
  métriques, schéma/lignes de base de données, seeds, graphe de pipelines et
  résumé d'architecture ;
- le fetch handler complet de Studio : SPA, base path, REST, GraphQL et MCP ;
- l'activation des capacités, les écritures de base de données et le garde SQL,
  le dry-run de seeds, les replays de job/agent/debug, l'application des scopes
  et l'isolation par tenant ;
- le service CLI (`doctor`, `capabilities`, `init`, dry-run et codes de sortie).

Aucun identifiant réel, aucune base de données et aucun modèle ne sont utilisés.
Les tokens de démonstration sont des placeholders ; l'application hôte possède
l'authentification de production et Studio ne persiste jamais un token bearer.

## Notes

- Studio est same-origin uniquement : pas de CORS, pas d'iframe, CSP stricte et
  `basePath` configurable.
- Une capacité désactivée ne coûte rien à l'exécution : elle ne monte ni route,
  ni table, ni commande, ni outil MCP, ni vue d'UI.
- La carte d'architecture est déterministe : elle scanne les sources et le
  manifest live, sans appel à un modèle ni au réseau.
- Voir le [README du package](https://github.com/protorians/raiton-studio) pour
  la référence complète des capacités.
