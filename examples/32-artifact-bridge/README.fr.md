# 32 — Artifact Bridge

[English](./README.md) | **Français**

L'**Artifact Bridge** est le chemin d'intégration privilégié des Bolts Raiton et
de tout artefact que le scanner par suffixe ne peut pas découvrir. Cet exemple
monte les deux côtés du contrat :

- un **bridge local** (`source/artifacts.bridge.ts`) qui déclare un contrôleur
  hors convention de nommage, un middleware global, des hooks de cycle de vie,
  un hook d'artefact et un plugin fonctionnel ;
- un **bridge de package** : `@raiton/i18n` déclare `package.json#raiton.artifacts`,
  donc son plugin, ses handlers CQRS et son serveur MCP sont découverts et
  montés sans une seule ligne d'enregistrement dans `source/main.ts`.

Le bridge reste optionnel : les fichiers conventionnels (`*.controller.ts`,
`*.service.ts`, …) continuent d'être découverts par le scan. C'est une
allowlist explicite pour tout le reste.

- Package : `@raiton/i18n` `^0.1.0-beta.1`
- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5734`, préfixe global `/api`

## Lancer

```bash
# Depuis ce dossier (examples/32-artifact-bridge)
bun install
cp .env.example .env
bun run dev
# http://localhost:5734/api/bridge/inventory
```

Depuis la racine du dépôt, utilisez le wrapper `dev:artifact-bridge` :

```bash
bun run dev:artifact-bridge
```

## Routes

Chaque réponse porte aussi les en-têtes ajoutés par le middleware du bridge :
`x-artifact-bridge: local` et `x-artifact-bridge-request: <uuid>`.

| Méthode | Chemin | Succès | Monté par |
| --- | --- | --- | --- |
| `GET` | `/api/reports/summary` | `200` liste de rapports | bridge local (`ReportController`, hors convention de suffixe) |
| `GET` | `/api/bridge/plugin-audit` | `200` `{plugin, mountedBy}` | bridge local (`{plugin: localAuditPlugin}`) |
| `GET` | `/api/bridge/inventory` | `200` manifeste du bridge | scan par suffixe (`*.controller.ts`) |

L'inventaire retourne l'état résolu du bridge : `file`, `loaded`, les
`packages` découverts, les `localFiles`, chaque artefact avec son `origin`
(`bridge` ou `package`), les entrées non résolues, les diagnostics et les
compteurs bridge/package. Les chemins sont relatifs : aucun chemin absolu du
système de fichiers n'est exposé.

## Ce qui est monté

| Fichier | Rôle |
| --- | --- |
| `source/artifacts.bridge.ts` | Bridge local : allowlist explicite des six artefacts hors convention. |
| `source/legacy/report.handlers.ts` | `ReportController` : un fichier sans `.controller.ts`, invisible pour le scan. |
| `source/bridge/request-stamp.middleware.ts` | Descripteur `{middleware}` : marquage global des réponses et identifiant de requête. |
| `source/bridge/lifecycle.hooks.ts` | Descripteurs `{hook: "onRequest"}` et `{hook: "onResponse"}`. |
| `source/bridge/report-audit.hook.ts` | Descripteur `{artifactHook}` : `@HookFor(ReportController)`. |
| `source/legacy/local-audit.ts` | Descripteur `{plugin}` : un objet `definePlugin` avec sa route et son hook. |
| `source/bridge/trail.ts` | Trace partagée par le middleware, les hooks et le plugin. |
| `source/controllers/bridge.controller.ts` | Contrôleur conventionnel qui expose l'inventaire du bridge. |
| `source/main.ts` | Démarre l'application ; ne monte aucun plugin ni contrôleur à la main. |
| `raiton.config.ts` | `rootDir`, chemin du bridge, allowlist de découverte des packages et bloc `i18n`. |
| `package.json` | Déclare `@raiton/i18n`, dont le champ `raiton.artifacts` alimente le bridge de package. |

## Entrées du bridge local

`defineArtifactBridge({artifacts: [...]})` accepte des classes décorées, des
spécificateurs de module, des chemins locaux et quatre descripteurs :

| Entrée | Type | Effet |
| --- | --- | --- |
| `ReportController` | `controller` | Classé par ses métadonnées de décorateur et compilé comme un contrôleur scanné. |
| `{middleware: requestStamp, name: "request-stamp"}` | `middleware` | Ajouté au pipeline global. |
| `{hook: "onRequest", handler: markRequestStart}` | `hook` | Hook de cycle de vie, exécuté une fois par requête. |
| `{hook: "onResponse", handler: auditResponse, priority: 10}` | `hook` | Exécuté après l'écriture de la réponse, ordonné par priorité. |
| `{artifactHook: ReportAuditHook, name: "report-audit"}` | `artifact-hook` | Enveloppe `ReportController.summary` via `@Hookable`. |
| `{plugin: localAuditPlugin, name: "local-audit"}` | `plugin` | Délègue à `application.register(plugin)`. |

L'ordre au runtime est important : `BridgeLoader.load()` résout le manifeste,
`mountHooks()` enregistre les hooks d'artefacts **avant** la compilation des
contrôleurs, puis `mount()` installe les autres artefacts. `source/main.ts`
n'appelle jamais ces API : `raiton dev`, `build` et `start` pilotent le bridge
pour le projet.

## Bridge de package

`@raiton/i18n` est une dépendance directe et déclare :

```json
"raiton": {
  "artifacts": "./source/artifacts.ts"
}
```

Raiton inspecte uniquement les dépendances directes : il n'y a pas de scan
récursif de `node_modules`. `raiton.config.ts` restreint la découverte avec
`artifacts.packageAllowlist: ["@raiton/i18n"]`. Dans `BridgeLoader.state`, les
artefacts résolus conservent `origin: "package"`, `package: "@raiton/i18n"` et
leur spécificateur de module ; `raiton artifact` et `raiton inspect` normalisent
toute entrée non scannée en `origin: "bridge"` et gardent le champ `package`
comme discriminant. `I18nPlugin` lit le bloc `i18n` de `raiton.config.ts`,
utilise l'adaptateur mémoire et n'ouvre aucune connexion réseau.

Les dépendances transitives ne sont jamais découvertes. Un package qui veut
exposer des artefacts doit déclarer `raiton` en `peerDependency` et livrer du
JavaScript exécutable par le runtime cible.

## Idempotence et diagnostics

- Les artefacts montés sont identifiés par `kind | name | file | package`. Monter
  deux fois le bridge (ou le scan plus le bridge) conserve le premier montage et
  émet un diagnostic informatif `BRIDGE_DUPLICATE_MOUNT`.
- Le hot reload ne réconcilie que les routes, middleware et hooks possédés par
  le bridge ; les artefacts scannés restent intacts.
- Les diagnostics stables incluent `BRIDGE_FILE_NOT_FOUND`,
  `BRIDGE_FILE_INVALID_EXPORT`, `BRIDGE_IMPORT_FAILED`,
  `BRIDGE_MODULE_NOT_FOUND`, `BRIDGE_ENTRY_INVALID`,
  `BRIDGE_ARTIFACT_NOT_FOUND`, `BRIDGE_ARTIFACT_AMBIGUOUS`,
  `BRIDGE_NAME_COLLISION`, `BRIDGE_PACKAGE_FIELD_INVALID`,
  `BRIDGE_HOOK_UNKNOWN`, `BRIDGE_ABI_MISMATCH`, `BRIDGE_RUNTIME_UNSUPPORTED` et
  `BRIDGE_NOT_BUNDLED`. Chacun porte une action et une URL de documentation.

```bash
bun raiton artifact --dump --json   # origine scan/bridge, type, package, fichier
bun raiton inspect --json          # section `bridge` du manifeste
bun raiton why GET /reports/summary   # chemin sans le préfixe global
bun raiton doctor                  # diagnostics du bridge
```

Sur Node.js, `raiton build` compile le bridge vers
`.raiton/server/artifacts.bridge.mjs` ; `raiton start` exécute le fichier compilé.
Bun importe directement `source/artifacts.bridge.ts`.

## Tests

```bash
bun test
```

La suite couvre :

- le chargement du bridge : fichier local, découverte du package, types et
  origines des artefacts, `unresolved` vide, aucun diagnostic d'erreur ;
- l'enregistrement du plugin `I18nPlugin` découvert via
  `package.json#raiton.artifacts` sur l'application ;
- le montage d'un contrôleur hors convention et de son hook d'artefact ;
- l'en-tête du middleware et les hooks de cycle de vie ;
- la route du plugin monté par le bridge et son propre hook `onResponse` ;
- le contrat de l'inventaire, avec des chemins relatifs uniquement ;
- le double montage : le hook de cycle de vie s'exécute toujours une seule fois
  par requête.

Aucun identifiant réel, appel réseau ou base de données n'est utilisé.

## Notes

- Le bridge ne remplace pas `main.ts` : le bootstrap, la configuration et le
  plugin OpenAPI restent dans `main.ts`.
- Les artefacts conventionnels continuent d'utiliser le scan par suffixe.
  Tout déplacer dans le bridge serait du bruit, pas une bonne pratique.
- L'exemple est pensé pour Bun. Sur Node.js, lancez `bun raiton build` avant
  `bun raiton start` pour que le bridge compilé existe.
- Voir le guide du framework (`docs/user-guide/artifact-bridge.md` dans le
  package `raiton`) pour le contrat complet des entrées et le hot reload.
