# Raiton Examples

Catalogue d'exemples d'intégration du framework backend **Raiton**.

Chaque exemple est un projet autonome, exécutable et testé. Ils servent de
référence vivante pour intégrer une fonctionnalité dans une application réelle :
routing, injection de dépendances, contrats, middlewares, authentification, puis
les modules avancés (events, queues, sockets, GraphQL, MCP…).

- Framework : [`raiton`](https://www.npmjs.com/package/raiton) `6.19.0-beta.39`
- Runtime principal : **Bun** (`>= 1.4`)
- Modules liés : `raiton-modules` — `@raiton/auth` (`07-auth-module`)

---

## Démarrage

```bash
bun install
bun run catalog     # liste les exemples disponibles
bun run test        # exécute tous les tests
bun run typecheck   # vérifie le typage de chaque exemple
```

Lancer un exemple :

```bash
bun run dev:hello
# puis http://localhost:5711/api/hello
```

Chaque exemple a son propre port pour pouvoir en lancer plusieurs en parallèle.
Les tests sont lancés **dans le répertoire de chaque exemple**, car Raiton lit sa
configuration et son `workdir` depuis le répertoire courant.

L'exemple `06-auth-jwt` lit son secret depuis un fichier `.env` :

```bash
cp examples/06-auth-jwt/.env.example examples/06-auth-jwt/.env
```

L'exemple `07-auth-module` lit le secret des access tokens du module :

```bash
cp examples/07-auth-module/.env.example examples/07-auth-module/.env
```

---

## Module `@raiton/auth` en local

`07-auth-module` consomme le module **depuis le dépôt voisin**, pas depuis
npm, pour permettre de tester et corriger le module avant publication :

```json
"@raiton/auth": "file:../../../raiton-auth"
```

Le chemin est **relatif** : le dépôt `raiton-auth` doit être cloné à côté de
`raiton-examples` (c'est ce que fait aussi la CI). Quand la version npm sera
publiée, remplacez la dépendance par la version sémantique :

```json
"@raiton/auth": "^0.1.0"
```

puis relancez `bun install`. Le pont de package Raiton découvre `AuthPlugin` et
les contrôleurs du module via `package.json#raiton.artifacts` : aucun montage
manuel n'est nécessaire dans `source/main.ts`.

> `bun raiton build` reste bloqué tant que le module est consommé en TypeScript
> depuis `node_modules` (esbuild n'applique pas `experimentalDecorators` à ces
> fichiers). `dev` et `test` fonctionnent. Voir
> [`examples/07-auth-module/README.md`](./examples/07-auth-module/README.md#build-de-production).

---

## Exemples disponibles

| Exemple | Description | Fonctionnalités | Port | Statut |
| --- | --- | --- | ---: | --- |
| [`01-hello-world`](./examples/01-hello-world) | Application minimale, premier contrôleur et route manuelle | `Application`, `@Controllable`, `@Get`, `@Param`, `@Output`, OpenAPI | 5711 | prêt |
| [`02-routing`](./examples/02-routing) | Paramètres, query, corps, statuts HTTP et routes manuelles | `@Param`, `@Query`, `@Body`, méthodes HTTP, réponses typées | 5712 | prêt |
| [`03-dependency-injection`](./examples/03-dependency-injection) | Service, dépôt et cycle de vie des instances | `@Injectable`, `@Inject`, `LifetimeEnum`, `onMount`/`onUnmount` | 5713 | prêt |
| [`04-validation-contracts`](./examples/04-validation-contracts) | Validation schema-first, contrat de sortie et erreurs stables | `@Input`, `@Output`, `@Example`, TypeBox, `VALIDATION_ERROR` | 5714 | prêt |
| [`05-middleware-guards`](./examples/05-middleware-guards) | Middleware global, middleware de contrôleur et guard nommé | `app.use`, `@Middleware`, `createGuardDecoration`, `context.state` | 5715 | prêt |
| [`06-auth-jwt`](./examples/06-auth-jwt) | Authentification JWT, rôles, scopes et routes publiques | `@Authenticate`, `@Public`, `@Roles`, `@Scopes`, `@CurrentUser` | 5716 | prêt |
| [`07-auth-module`](./examples/07-auth-module) | Module `@raiton/auth` : identité, sessions, organisations et RBAC | `AuthPlugin`, adaptateur mémoire, `@Tenant`, `@Can`, CLI `auth` | 5717 | prêt |
| [`08-websockets`](./examples/08-websockets) | Chat temps réel : namespaces, événements et état partagé | `@Socket`, `@OnSocketMessage`, `@OnSocketEvent`, `RaitonResponses` | 5718 | prêt |
| [`09-events`](./examples/09-events) | Contrats d'événements, subscriber, événement dérivé et projection | `defineEvent`, `@EventSubscriber`, `@OnEvent`, `EventBus`, idempotence | 5719 | prêt |
| [`10-scheduler`](./examples/10-scheduler) | Cron, intervalles, timeout, tâche nommée et file mémoire | `@Scheduler`, `@Cron`, `@Every`, `@Timeout`, `@Task`, `SchedulerManager` | 5720 | prêt |
| [`11-plugins`](./examples/11-plugins) | Hooks, middleware, routes de plugin et composition de scope | `@Plugin`, `PluginScope`, `definePlugin`, `scope.register` | 5721 | prêt |
| [`12-mcp`](./examples/12-mcp) | Serveur MCP : outils, prompts, ressources et scopes | `@McpServer`, `@McpTool`, `@McpArg`, `@McpResource`, `mcpPlugin` | 5722 | prêt |
| [`13-graphql`](./examples/13-graphql) | API GraphQL : types, queries, mutations et validation | `@Resolver`, `@Query`, `@Mutation`, `@Arg`, TypeBox | 5723 | prêt |
| [`14-queues`](./examples/14-queues) | Files de jobs : processors, workers, retries et exploitation | `@Processor`, `@Process`, `@InjectQueue`, `QueueService` | 5724 | prêt |
| [`15-cqrs`](./examples/15-cqrs) | Commandes, requêtes, handlers, idempotence et async | `defineCommand`, `defineQuery`, `@CommandHandler`, `@QueryHandler` | 5725 | prêt |

> Le catalogue est aussi lisible en machine : `bun run catalog -- --json`.

---

## Structure d'un exemple

```text
examples/01-hello-world/
├── example.json              # métadonnées du catalogue
├── package.json              # projet Bun autonome
├── raiton.config.ts          # configuration Raiton (port, préfixe, artefacts)
├── tsconfig.json             # extends ../../tsconfig.base.json
├── source/
│   ├── main.ts               # bootstrapper Raiton
│   └── controllers/          # artifacts découverts par le scanner
├── tests/
│   └── *.test.ts             # tests bun:test
└── README.md                 # objectif, routes et commandes
```

Conventions :

- un exemple = un dossier `examples/NN-sujet` ;
- le port est unique et déclaré dans `example.json` et `raiton.config.ts` ;
- chaque exemple possède des tests automatisés ; la plupart n'ouvrent aucun
  port, les sockets démarrent un serveur éphémère sur un port libre ;
- le README de l'exemple décrit les routes et les concepts illustrés.

---

## Ajouter un exemple

1. Copier un exemple proche et renommer son `package.json` (`@raiton-examples/…`).
2. Choisir un port libre et un préfixe global (`/api` par défaut).
3. Écrire le contrôleur dans `source/controllers/*.controller.ts`.
4. Ajouter le test et les métadonnées `example.json`.
5. Mettre à jour le tableau ci-dessus et les scripts racine si nécessaire.
6. Vérifier avec `bun install`, `bun run test` et `bun run typecheck`.

Chaque `tsconfig.json` d'exemple mappe les types Raiton vers `build/types` du
package (`paths`). Ce contournement évite l'incohérence de types entre
`raiton/types` (source) et `raiton/core` (build) dans la version bêta actuelle.
Conservez ces mappings en ajoutant un exemple.

Le scanner Raiton découvre les fichiers par suffixe : `.controller.ts`,
`.service.ts`, `.repository.ts`, `.dto.ts`, `.plugin.ts`, `.socket.ts`,
`.scheduler.ts`, `.event.ts`, `.subscriber.ts`, `.mcp.ts`, etc.

---

## Feuille de route

Les 15 exemples de la feuille de route initiale sont couverts :

- `01` → `07` : socle HTTP, injection, contrats, auth et module `@raiton/auth` ;
- `08` : WebSockets et état par connexion ;
- `09` : événements, subscribers et projections ;
- `10` : scheduler cron/intervalle/timeout et tâches nommées ;
- `11` : plugins, hooks et composition de scope ;
- `12` : serveur MCP ;
- `13` : GraphQL ;
- `14` : files de jobs ;
- `15` : CQRS.

Les prochaines contributions peuvent ajouter des exemples ciblés (cache/ETag,
observabilité, SSE, fédération, ORM) sans modifier la structure du catalogue.

---

## Notes

- Raiton est en version bêta : les exemples ciblent une version **épinglée** pour
  rester reproductibles. Mettre à jour `raiton` dans chaque `package.json` pour
  tester une nouvelle version.
- La majorité des tests utilisent `compileController` et `Application.handle` :
  ils n'ouvrent aucun port et restent rapides.
- `08-websockets` démarre un vrai serveur Bun sur un port libre pour tester le
  handshake et les trames WebSocket ; `10-scheduler`, `14-queues` et `15-cqrs`
  démarrent leurs runtimes en mémoire et les arrêtent dans `afterAll`.
- Les erreurs suivent le catalogue stable Raiton (`VALIDATION_ERROR`,
  `UNAUTHORIZED`, `FORBIDDEN`, etc.). Voir la documentation du framework pour le
  détail des codes.
