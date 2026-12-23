# Raiton Examples

[English](./README.md) | **Français**

Catalogue d'exemples d'intégration du framework backend **Raiton**. Chaque
exemple est un projet Bun autonome : il peut être installé, lancé, testé et
inspecté seul, sans la racine du dépôt.

Ils servent de référence vivante pour intégrer une fonctionnalité dans une
application réelle : routing HTTP, injection de dépendances, contrats,
middlewares, authentification, puis les modules avancés (events, queues,
sockets, GraphQL, MCP, IA, vault, agents, hooks…).

- Framework : [`raiton`](https://www.npmjs.com/package/raiton) `6.23.2-beta.51`
- Runtime : **Bun** (`>= 1.4`)
- Bolts utilisés : `raiton-bolts` — `@raiton/auth` (`07-auth-module`),
  `@raiton/ai` (`16-ai`), `@raiton/agents` (`25-agents-module`),
  `@raiton/compliance` (`18-compliance`), `@raiton/gateway` (`33-gateway`),
  `@raiton/i18n` (`19-i18n`), `@raiton/knowledge` (`20-knowledge`),
  `@raiton/notify` (`21-notify`), `@raiton/storage` (`22-storage`),
  `@raiton/studio` (`31-studio`) et `@raiton/vault` (`24-vault-module`)

## Sommaire

- [Prérequis](#prérequis)
- [Démarrage rapide](#démarrage-rapide)
- [Catalogue des exemples](#catalogue-des-exemples)
- [Anatomie d'un exemple](#anatomie-dun-exemple)
- [Conventions](#conventions)
- [Lancer et tester](#lancer-et-tester)
- [Fichiers d'environnement](#fichiers-denvironnement)
- [Les modules `@raiton/*`](#les-modules-raiton)
- [Ajouter un exemple](#ajouter-un-exemple)
- [Dépannage](#dépannage)
- [Feuille de route](#feuille-de-route)

## Prérequis

| Besoin | Version | Remarque |
| --- | --- | --- |
| Bun | `>= 1.4` | Runtime, gestionnaire de paquets et lanceur de tests |
| Node.js | `>= 20` | Optionnel ; certains outils l'attendent |
| Git | récent | Nécessaire pour cloner le dépôt |

Aucune installation globale de Raiton n'est requise : la CLI provient de la
dépendance `raiton` de chaque exemple (`bun raiton …`).

## Démarrage rapide

```bash
bun install          # installe tous les exemples du workspace
bun run catalog      # liste les exemples avec leur port et leurs fonctionnalités
bun run test         # exécute tous les tests
bun run typecheck    # vérifie le typage de chaque exemple
```

Lancer un exemple :

```bash
bun run dev:hello
# puis http://localhost:5711/api/hello
```

Chaque exemple a son propre port pour pouvoir en lancer plusieurs en parallèle.
Les tests sont lancés **dans le répertoire de chaque exemple**, car Raiton lit sa
configuration et son `workdir` depuis le répertoire courant.

Le catalogue est aussi lisible en machine :

```bash
bun run catalog -- --json
```

## Catalogue des exemples

| Exemple | Ce qu'il démontre | APIs principales | Port | Statut |
| --- | --- | --- | ---: | --- |
| [`01-hello-world`](./examples/01-hello-world) | Application minimale, premier contrôleur, contrat de sortie et routes manuelles | `Application`, `@Controllable`, `@Get`, `@Param`, `@Output`, OpenAPI | 5711 | prêt |
| [`02-routing`](./examples/02-routing) | Paramètres d'URL, query string, corps, statuts HTTP et routes manuelles | `@Param`, `@Query`, `@Body`, `HttpException`, méthodes HTTP | 5712 | prêt |
| [`03-dependency-injection`](./examples/03-dependency-injection) | Services, dépôts et cycle de vie des instances | `@Injectable`, `@Inject`, `LifetimeEnum`, `onMount`/`onUnmount` | 5713 | prêt |
| [`04-validation-contracts`](./examples/04-validation-contracts) | Validation schema-first entrée/sortie et erreurs stables | `@Input`, `@Output`, `@Example`, TypeBox, `VALIDATION_ERROR` | 5714 | prêt |
| [`05-middleware-guards`](./examples/05-middleware-guards) | Middleware global bridgé localement, middleware de contrôleur et guard nommé | `artifacts.bridge.ts`, `{middleware}`, `@Middleware`, `createGuardDecoration`, `context.state` | 5715 | prêt |
| [`06-auth-jwt`](./examples/06-auth-jwt) | Authentification JWT, rôles, scopes et routes publiques | `@Authenticate`, `@Public`, `@Roles`, `@Scopes`, `@CurrentUser` | 5716 | prêt |
| [`07-auth-module`](./examples/07-auth-module) | `@raiton/auth` : identités, sessions, organisations et RBAC | `AuthPlugin`, adaptateur mémoire, `@Tenant`, `@Can`, CLI `auth` | 5717 | prêt |
| [`08-websockets`](./examples/08-websockets) | Chat temps réel : namespaces, événements et état partagé | `@Socket`, `@OnSocketMessage`, `@OnSocketEvent`, `RaitonResponses` | 5718 | prêt |
| [`09-events`](./examples/09-events) | Contrats d'événements, subscribers, événements dérivés et projections | `defineEvent`, `@EventSubscriber`, `@OnEvent`, `EventBus`, idempotence | 5719 | prêt |
| [`10-scheduler`](./examples/10-scheduler) | Cron, intervalles, timeouts, tâches nommées et file mémoire | `@Scheduler`, `@Cron`, `@Every`, `@Timeout`, `@Task`, `SchedulerManager` | 5720 | prêt |
| [`11-plugins`](./examples/11-plugins) | Hooks, middleware, routes de plugin, plugins fonctionnels bridgés et composition de scope | `@Plugin`, `PluginScope`, `definePlugin`, `artifacts.bridge.ts`, `{plugin}` | 5721 | prêt |
| [`12-mcp`](./examples/12-mcp) | Serveur MCP : outils, prompts, ressources et scopes | `@McpServer`, `@McpTool`, `@McpArg`, `@McpResource`, `mcpPlugin` | 5722 | prêt |
| [`13-graphql`](./examples/13-graphql) | API GraphQL : types, queries, mutations et validation | `@Resolver`, `@Query`, `@Mutation`, `@Arg`, TypeBox | 5723 | prêt |
| [`14-queues`](./examples/14-queues) | Files de jobs : processors, workers, retries et exploitation | `@Processor`, `@Process`, `@InjectQueue`, `QueueService` | 5724 | prêt |
| [`15-cqrs`](./examples/15-cqrs) | Commandes, requêtes, handlers, idempotence et async | `defineCommand`, `defineQuery`, `@CommandHandler`, `@QueryHandler` | 5725 | prêt |
| [`16-ai`](./examples/16-ai) | `@raiton/ai` : passerelle, routage, cache et provider hors-ligne | `AiPlugin`, `AiRuntime`, `Gateway`, fake provider, cache | 5740 | prêt |
| [`18-compliance`](./examples/18-compliance) | `@raiton/compliance` : classification, hooks et DSR | `CompliancePlugin`, classification, masking, DSR, evidence | 5742 | prêt |
| [`19-i18n`](./examples/19-i18n) | `@raiton/i18n` : catalogues, ICU et négociation de locale | `I18nPlugin`, catalogues, ICU, `Accept-Language`, fallback | 5743 | prêt |
| [`20-knowledge`](./examples/20-knowledge) | `@raiton/knowledge` : ingestion, RAG et citations | `KnowledgePlugin`, `MemoryConnector`, retrieval, citations | 5744 | prêt |
| [`21-notify`](./examples/21-notify) | `@raiton/notify` : templates et livraison multi-canal | `NotifyPlugin`, templates, email, in-app, deliveries | 5745 | prêt |
| [`22-storage`](./examples/22-storage) | `@raiton/storage` : buckets, uploads et URL présignées | `StoragePlugin`, buckets, uploads, presigned URLs, quotas | 5746 | prêt |
| [`24-vault-module`](./examples/24-vault-module) | `@raiton/vault` : clés tenant et chiffrement d'enveloppe | `VaultPlugin`, keys, envelope encryption, audit | 5747 | prêt |
| [`25-agents-module`](./examples/25-agents-module) | `@raiton/agents` : artefacts, tools, planning et traces | `AgentsPlugin`, `@Agent`, `@Tool`, `FakeAgentModel` | 5748 | prêt |
| [`26-modules`](./examples/26-modules) | Modules du framework : capacités, adaptateurs, dépendances et santé | `defineModule`, `@Module`, `ModuleManager`, `createModuleHarness` | 5726 | prêt |
| [`27-agent-runtime`](./examples/27-agent-runtime) | Runtime d'agents du framework : provider, outils, guardrails et traces | `defineProvider`, `@Agent`, `@AgentTool`, `AgentRuntime` | 5727 | prêt |
| [`28-vault-runtime`](./examples/28-vault-runtime) | Vault du framework : enveloppe, champs chiffrés et crypto-shredding | `VaultRuntime`, `@Encrypted`, `encryptEntity`, `rotate`, `shred` | 5728 | prêt |
| [`29-kits`](./examples/29-kits) | Kits métier du framework : capacités, ressources et scaffold | `@Kit`, `defineKit`, `installKit`, `scaffoldKit` | 5729 | prêt |
| [`30-hooks`](./examples/30-hooks) | Hooks de cycle de vie et hooks d'objets observables | `@Hookable`, `@HookFor`, `@Before`, `@Around`, `@After`, `@OnError` | 5730 | prêt |
| [`31-studio`](./examples/31-studio) | Console complète pilotée par les contrats, préchargée pour les douze capacités : SPA/API embarquées, tenants, écritures gardées, seeds, hub et cartes d'architecture | `@raiton/studio`, `StudioWorkspacePlugin`, `createStudioFetchHandler`, `package.json#raiton.artifacts`, REST, GraphQL, MCP | 5731 | prêt |
| [`32-artifact-bridge`](./examples/32-artifact-bridge) | Artifact Bridge local et de package : artefacts hors convention, middleware, hooks et découverte des Bolts | `defineArtifactBridge`, `BridgeLoader`, `raiton.artifacts`, `{middleware}`, `{hook}`, `{artifactHook}`, `{plugin}` | 5734 | prêt |
| [`33-gateway`](./examples/33-gateway) | `@raiton/gateway` : plan de contrôle, registre de services, routage edge, politiques deny-overrides, identité de service, audit fail-closed et simulation | `GatewayPlugin`, `GatewayRuntime`, `package.json#raiton.artifacts`, `GatewayHooks`, `edge.handle`, `simulateRoute`, `issueToken` | 5735 | prêt |

> Les exemples `16-ai` à `25-agents-module` intègrent les Bolts publiés
> (`@raiton/ai`, `@raiton/compliance`, `@raiton/i18n`, `@raiton/knowledge`,
> `@raiton/notify`, `@raiton/storage`, `@raiton/vault`, `@raiton/agents`). Les
> exemples `26-modules` à `30-hooks` couvrent les runtimes du framework
> (`modules`, `agents`, `vault`, `kits`, `hooks`), sans dépendance à un Bolt.
> `31-studio` intègre la console publiée `@raiton/studio`, découverte via
> `package.json#raiton.artifacts` sans `app.register` manuel, et monte un
> workspace préchargé qui sert la SPA et l'API complètes sous `/studio`.
> `32-artifact-bridge` monte un Bolt via `package.json#raiton.artifacts` et
> ajoute un `source/artifacts.bridge.ts` local pour les artefacts hors
> convention. Le même mécanisme remplace l'`app.use` manuel de
> `05-middleware-guards` et les `app.register` manuels de `11-plugins` par un
> `source/artifacts.bridge.ts` local.
> `33-gateway` monte le Bolt publié `@raiton/gateway` via
> `package.json#raiton.artifacts`, initialise un service `orders` en mémoire
> par le plan de contrôle, puis pilote le service edge avec des hooks de
> démonstration et un transport mémoire (sans réseau ni base de données).

## Anatomie d'un exemple

```text
examples/01-hello-world/
├── example.json              # métadonnées du catalogue (titre, features, port)
├── package.json              # projet Bun autonome
├── raiton.config.ts          # configuration Raiton (port, préfixe, artefacts)
├── tsconfig.json             # extends ../../tsconfig.base.json
├── source/
│   ├── main.ts               # bootstrapper Raiton
│   └── controllers/          # artefacts découverts par le scanner
├── tests/
│   └── *.test.ts             # suites bun:test
├── README.md                 # documentation anglaise (par défaut)
└── README.fr.md              # traduction française
```

## Conventions

- Un exemple = un dossier `examples/NN-sujet`.
- Le port est unique et déclaré à la fois dans `example.json` et
  `raiton.config.ts`.
- Chaque exemple possède des tests automatisés. La plupart n'ouvrent aucun port ;
  les exemples de sockets démarrent un vrai serveur sur un port éphémère et le
  ferment dans `afterAll`.
- Le README décrit les routes, les erreurs, les tests et les concepts illustrés.
- Style de code : 4 espaces, guillemets doubles, sans point-virgule, TypeScript
  strict.
- Le scanner découvre les fichiers par suffixe : `.controller.ts`,
  `.service.ts`, `.repository.ts`, `.dto.ts`, `.plugin.ts`, `.socket.ts`,
  `.scheduler.ts`, `.event.ts`, `.subscriber.ts`, `.mcp.ts`, etc.
- Tout ce que le scanner ne peut pas découvrir — classes hors convention,
  middleware, hooks de cycle de vie, hooks d'artefacts et plugins pontés —
  passe par `source/artifacts.bridge.ts`. Les Bolts sont montés via
  `package.json#raiton.artifacts` ; `source/main.ts` ne les monte jamais à la
  main.

## Lancer et tester

```bash
# Tous les exemples
bun run test
bun run typecheck

# Un seul exemple (par sous-chaîne)
bun run scripts/test.ts routing
bun run scripts/typecheck.ts

# Dans un exemple
cd examples/02-routing
bun test
bun x tsc -p tsconfig.json --noEmit
bun raiton routes
bun raiton inspect --json
bun raiton doctor
```

Les scripts racine suivent le motif `dev:<nom>` / `test:<nom>`, par exemple
`bun run dev:routing` et `bun run test:routing`.

## Fichiers d'environnement

Seuls les exemples qui ont besoin de secrets fournissent un `.env.example` :

```bash
cp examples/06-auth-jwt/.env.example examples/06-auth-jwt/.env
cp examples/07-auth-module/.env.example examples/07-auth-module/.env
cp examples/33-gateway/.env.example examples/33-gateway/.env
```

Ne commitez jamais un vrai `.env` : il est ignoré par Git.

## Les modules `@raiton/*`

Les exemples de Bolts consomment des **versions publiées sur npmjs**, déclarées
dans chaque `package.json` (par exemple `"@raiton/ai": "^0.3.0"`). Ils n'utilisent
jamais de dépendance `workspace:`, `file:` ou `link:`. Chaque exemple reste ainsi
reproductible et installable seul.

Pour tester une évolution non publiée d'un module, publiez une prerelease sur
npmjs (`0.0.0-next.N`, `0.0.0-beta.N`, …), ajustez la plage dans l'exemple,
lancez `bun install`, puis revenez à la version stable après publication.

Le pont du framework découvre les plugins (`AuthPlugin`, `AiPlugin`, …) et les
contrôleurs des modules via le champ `raiton.artifacts` du `package.json` : aucun
montage manuel n'est nécessaire dans `source/main.ts`.

> `bun raiton build` peut rester bloqué tant qu'un module est consommé en
> TypeScript depuis `node_modules` (esbuild n'applique pas
> `experimentalDecorators` à ces fichiers). `dev` et `test` fonctionnent. Voir
> [`examples/07-auth-module/README.md`](./examples/07-auth-module/README.md).

## Ajouter un exemple

1. Copier un exemple proche et renommer son `package.json`
   (`@raiton-examples/…`).
2. Choisir un port libre et un préfixe global (`/api` par défaut).
3. Écrire le contrôleur dans `source/controllers/*.controller.ts`.
4. Ajouter les tests et les métadonnées `example.json`.
5. Mettre à jour le tableau ci-dessus, les scripts racine et `README.md`.
6. Vérifier avec `bun install`, `bun run test` et `bun run typecheck`.

Chaque `tsconfig.json` d'exemple mappe les types Raiton vers `build/types` du
package (`paths`). Ce contournement évite l'incohérence de types entre
`raiton/types` (source) et `raiton/core` (build) dans la version bêta actuelle.
Conservez ces mappings en ajoutant un exemple.

## Dépannage

| Symptôme | Cause probable | Correction |
| --- | --- | --- |
| `Cannot find module 'raiton'` | Dépendances non installées | `bun install` depuis la racine |
| Toutes les routes répondent `404` | Mauvais préfixe ou port | Les routes vivent sous `/api` ; vérifier `raiton.config.ts` |
| Module `@raiton/*` introuvable | Bolt non publié sur cette plage | `npm view @raiton/<name> versions`, puis ajuster la plage |
| Les décorateurs échouent au build | Sources TypeScript tirées de `node_modules` | Utiliser `dev`/`test`, ou consommer un package compilé |
| Tests verts isolément, rouges en série | Port partagé ou runtime non arrêté | Ports éphémères et arrêt dans `afterAll` |

## Feuille de route

Les exemples du catalogue sont couverts :

- `01` → `07` : socle HTTP, injection, contrats, auth et module `@raiton/auth` ;
- `08` : WebSockets et état par connexion ;
- `09` : événements, subscribers et projections ;
- `10` : scheduler cron/intervalle/timeout et tâches nommées ;
- `11` : plugins, hooks et composition de scope ;
- `12` : serveur MCP ;
- `13` : GraphQL ;
- `14` : files de jobs ;
- `15` : CQRS ;
- `16-ai` : passerelle `@raiton/ai`, routage, cache et provider hors-ligne ;
- `18-compliance` : classification PII, hooks de modules et DSR ;
- `19-i18n` : catalogues, messages ICU et négociation de locale ;
- `20-knowledge` : ingestion, recherche hybride et citations ;
- `21-notify` : templates versionnés et livraison multi-canal ;
- `22-storage` : buckets privés, uploads et URL présignées ;
- `24-vault-module` : clés tenant et chiffrement d'enveloppe `@raiton/vault` ;
- `25-agents-module` : artefacts d'agents, tools et traces `@raiton/agents` ;
- `26-modules` : modules du framework, capacités et health-check ;
- `27-agent-runtime` : provider, agent outillé, guardrails et traces ;
- `28-vault-runtime` : enveloppe, champs chiffrés, signature et crypto-shredding ;
- `29-kits` : kits métier, ressources, conformité et scaffold ;
- `30-hooks` : hooks de cycle de vie et hooks d'objets observables ;
- `31-studio` : console complète pilotée par les capacités avec workspace préchargé, SPA/API embarquées, tenants, écritures de base de données gardées, seeds, hub et cartes d'architecture ;
- `32-artifact-bridge` : découverte Artifact Bridge locale et de package, middleware, hooks et plugins bridgés ;
- `33-gateway` : plan de contrôle `@raiton/gateway`, routage edge, politiques, identité, audit et simulation.

Les prochaines contributions peuvent ajouter des exemples ciblés (cache/ETag,
observabilité, CSRF, HTTPS, SSE, fédération, ORM) sans modifier la structure du
catalogue.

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
