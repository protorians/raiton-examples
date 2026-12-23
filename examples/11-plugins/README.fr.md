# 11 — Plugins

[English](./README.md) | **Français**

Plugins décorés, hooks de cycle de vie de la requête, middleware global, routes
propres aux plugins et composition de scopes avec un sous-plugin.

- Framework : `raiton` `6.23.2-beta.51`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5721`, préfixe global `/api`

## Lancer

```bash
bun install            # depuis la racine du dépôt
bun run dev:plugins    # depuis la racine du dépôt
# ou
cd examples/11-plugins && bun run dev
```

Le serveur écoute sur **http://localhost:5721** avec le préfixe `/api`.

## Plugins

| Plugin | Déclaration | Origine | Effets |
| --- | --- | --- | --- |
| `TelemetryPlugin` | `@Plugin({name: "telemetry"})` | scan `*.plugin.ts` | hooks `onRequest`/`onResponse`, middleware `x-telemetry`, `GET /telemetry/summary` |
| `AnalyticsPlugin` | `@Plugin({name: "analytics"})` | scan `*.plugin.ts` | hook `onRequest`, compose `AnalyticsRoutesPlugin` |
| `AnalyticsRoutesPlugin` | `@Plugin({name: "analytics-routes"})` | `scope.register()` | `GET /analytics/summary`, `GET /analytics/events`, `POST /analytics/events` |
| `internalPlugin` | `definePlugin(setup, "internal")` | `artifacts.bridge.ts` (`{plugin}`) | `GET /internal/ping` |
| `secureInternalPlugin` | `definePlugin(setup, "internal-secure")` | `artifacts.bridge.ts` (`{plugin}`) | middleware bloquant + `GET /internal/secure` |

Deux plugins décorés sont découverts par le scanner parce que leur nom de
fichier se termine par `.plugin.ts`. `internal-routes.ts` n'utilise
volontairement pas ce suffixe : les deux plugins fonctionnels sont déclarés dans
`source/artifacts.bridge.ts`, ce qui montre comment des plugins hors convention
atteignent l'application sans aucun `app.register(...)` dans `main.ts`.

`analytics-routes.ts` est également sans suffixe : il n'est monté que par
`AnalyticsPlugin` → `scope.register(AnalyticsRoutesPlugin)`, donc il ne peut pas
être monté deux fois.

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/status` | Route de contrôleur, observée par le plugin de télémétrie |
| `GET` | `/api/telemetry/summary` | Requêtes observées : total, durée moyenne, statuts, entrées récentes |
| `GET` | `/api/analytics/summary` | Nombre de visites, d'événements, compteurs par nom, événements récents |
| `GET` | `/api/analytics/events` | Journal d'événements, filtre `name` et page `limit` optionnels |
| `POST` | `/api/analytics/events` | Enregistre `{name, props}` |
| `GET` | `/api/internal/ping` | Route du plugin fonctionnel monté par le bridge |
| `GET` | `/api/internal/secure` | Route protégée par un middleware bloquant (`x-internal-token`) |
| `GET` | `/api/docs`, `/api/docs/json` | Page et document OpenAPI (hors production) |

## Contrat HTTP

| Requête | Statut | Corps | Remarques |
| --- | ---: | --- | --- |
| `GET /api/status` | `200` | `{"status":"ok","uptimeMs":n,"plugins":["telemetry","analytics","internal"]}` | La réponse porte `x-telemetry: on` |
| `GET /api/telemetry/summary` | `200` | `{"total":n,"averageMs":n,"byStatus":{"200":n,…},"recent":[…]}` | `recent` contient les 10 dernières entrées, les plus récentes d'abord ; le résumé lui-même n'est pas encore compté |
| `GET /api/analytics/summary` | `200` | `{"visits":n,"events":n,"names":{"signup":n},"recentEvents":[…]}` | `visits` compte chaque requête vue par le hook analytics |
| `GET /api/analytics/events` | `200` | `{"statusCode":200,"data":{"events":[…],"total":n,"name":null}}` | Les plus récents d'abord ; `total` compte les correspondances avant `limit` |
| `GET /api/analytics/events?name=signup` | `200` | `{"data":{"name":"signup",…}}` | Correspondance exacte et sensible à la casse ; un `name` vide est ignoré (`name: null`) |
| `GET /api/analytics/events?limit=1` | `200` | `{"data":{"events":[un],"total":n}}` | `limit` est un entier dans `1..100` |
| `GET /api/analytics/events?limit=0` (aussi `101`, `abc`, `1.5`, vide) | `400` | `{"statusCode":400,"error":true,"message":"limit must be an integer between 1 and 100","errorCode":"VALIDATION_ERROR"}` | Aucune clé `data` en cas d'erreur |
| `POST /api/analytics/events` | `201` | `{"statusCode":201,"data":{"id":"<uuid>","name":"signup","props":{…},"at":"<ISO-8601>"}}` | `name` est nettoyé des espaces ; `props` vaut `{}` par défaut |
| `POST /api/analytics/events` sans `name` exploitable | `400` | `{"statusCode":400,"error":true,"message":"name is required","errorCode":"VALIDATION_ERROR"}` | Rien n'est enregistré |
| `GET /api/internal/ping` | `200` | `{"pong":true,"scope":"internal","at":"<ISO-8601>"}` | Jamais bloquée par le plugin sécurisé |
| `GET /api/internal/secure` sans `x-internal-token` | `401` | `{"statusCode":401,"error":true,"message":"x-internal-token requis","errorCode":"UNAUTHORIZED"}` | Le middleware retourne sans appeler `next()` |
| `GET /api/internal/secure` avec `x-internal-token: internal-demo-token` | `200` | `{"secure":true,"scope":"internal-secure"}` | La valeur de l'en-tête doit correspondre exactement |
| Chemin inconnu | `404` | enveloppe du framework (`error`, `schemaVersion`, `code: "NOT_FOUND"`, `statusCode`, `message`, `docsUrl`, `requestId`) | Toujours observé par les hooks, et porte encore `x-telemetry: on` |

Les routes propres aux plugins contournent les contrats de contrôleur : les
erreurs de validation utilisent donc l'enveloppe des plugins
`{statusCode, error, message, errorCode}`. Les erreurs du framework (`404`)
gardent l'enveloppe standard ci-dessous.

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "NOT_FOUND",
  "statusCode": 404,
  "message": "Not Found",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/routing/",
  "requestId": "…"
}
```

## Essayer

```bash
curl -i http://localhost:5721/api/status
# HTTP/1.1 200 OK
# x-telemetry: on
# {"status":"ok","uptimeMs":3,"plugins":["telemetry","analytics","internal"]}

curl http://localhost:5721/api/telemetry/summary
# {"total":0,"averageMs":0,"byStatus":{},"recent":[]}

curl -X POST http://localhost:5721/api/analytics/events \
  -H 'content-type: application/json' \
  -d '{"name":"signup","props":{"plan":"pro"}}'
# {"statusCode":201,"data":{"id":"…","name":"signup","props":{"plan":"pro"},"at":"2026-…"}}

curl -X POST http://localhost:5721/api/analytics/events \
  -H 'content-type: application/json' \
  -d '{"name":"login"}'
curl http://localhost:5721/api/analytics/summary
# {"visits":5,"events":2,"names":{"signup":1,"login":1},"recentEvents":[…]}

curl 'http://localhost:5721/api/analytics/events?name=signup&limit=1'
# {"statusCode":200,"data":{"events":[{"name":"signup",…}],"total":1,"name":"signup"}}

curl -i 'http://localhost:5721/api/analytics/events?limit=0'
# HTTP/1.1 400 Bad Request
# {"statusCode":400,"error":true,"message":"limit must be an integer between 1 and 100","errorCode":"VALIDATION_ERROR"}

curl -i http://localhost:5721/api/internal/secure
# HTTP/1.1 401 Unauthorized
# {"statusCode":401,"error":true,"message":"x-internal-token requis","errorCode":"UNAUTHORIZED"}

curl -i http://localhost:5721/api/internal/secure -H 'x-internal-token: internal-demo-token'
# HTTP/1.1 200 OK
# {"secure":true,"scope":"internal-secure"}
```

## Ce que montre l'exemple

- `source/main.ts` — construit l'`Application` depuis `raiton.config.ts`, puis
  monte le plugin OpenAPI hors production. Il n'enregistre aucun plugin à la
  main : les plugins décorés sont scannés, les plugins fonctionnels sont bridgés.
- `source/artifacts.bridge.ts` — le bridge local. Ses descripteurs
  `{plugin: internalPlugin}` et `{plugin: secureInternalPlugin}` délèguent à
  `application.register(...)` : `internal-routes.ts` est monté une seule fois
  bien qu'il n'ait pas le suffixe `.plugin.ts`.
- `source/plugins/telemetry.plugin.ts` — un `@Plugin` avec les trois surfaces
  d'un `PluginScope` : `addHook("onRequest" | "onResponse")`, `use(middleware)`
  et `get(path, handler)`. Le service est injecté par `@Inject`.
- `source/plugins/analytics.plugin.ts` — plugin parent : un hook global, puis
  `scope.register(AnalyticsRoutesPlugin)`. Parent et enfant partagent routeur,
  pile de middlewares et hooks.
- `source/plugins/internal-routes.ts` — deux plugins `definePlugin(...)` :
  `internalPlugin` (route simple) et `secureInternalPlugin` (middleware bloquant
  plus route). Aucun ne porte le suffixe `.plugin.ts`.
- `source/analytics/analytics-routes.ts` — le sous-plugin. Il analyse lui-même sa
  query string et valide `limit`, car les routes de plugin reçoivent le contexte
  brut.
- `source/analytics/analytics.service.ts` — journal d'événements et compteur de
  visites en singleton, bornés à 100 entrées (les plus anciennes sont
  supprimées).
- `source/telemetry/telemetry.service.ts` — journal d'observations en singleton,
  borné à 100 entrées. Il enveloppe `reply.status` dans `onRequest` pour observer
  le statut réel, y compris les réponses `404`/`405` du framework qui
  n'atteignent jamais un handler.
- `source/controllers/status.controller.ts` — `@Controllable("/status")` avec un
  seul `@Get("/")`.
- `tests/plugins.test.ts` — 11 tests d'intégration via `Application.handle`.

## Concepts clés

### Découverte par suffixe

`raiton.config.ts` liste `"plugin"` dans `artifacts.types`. Tout fichier
`*.plugin.ts` sous `source/` est monté au démarrage. Un fichier `.ts` simple ne
l'est pas : c'est pourquoi `internal-routes.ts` passe par le bridge local et
`analytics-routes.ts` par la composition `scope.register`.

### `setup(scope)` est le point d'entrée unique

Un plugin décoré implémente `setup(scope: PluginScope)`. Tout ce qu'il apporte
passe par ce scope. `PluginScope` n'expose un raccourci que pour `GET` ;
utilisez `HttpMethod.POST`/`.PUT`/… avec `scope.route(method, path, handler)`
pour les autres verbes.

### `scope.use(...)` alimente un pipeline partagé

C'est le point subtil de l'exemple : un middleware enregistré par un plugin
n'est **pas** limité aux routes de ce plugin. Il rejoint le pipeline partagé par
tout le scope, donc il s'exécute pour chaque requête. `secureInternalPlugin`
doit donc filtrer lui-même le chemin :

```ts
scope.use(async ({context, next}) => {
    const pathname = context.req.url.split("?")[0]
    if (!pathname.endsWith("/internal/secure")) return next()
    if (context.req.headers.get("x-internal-token") !== INTERNAL_TOKEN) {
        context.reply.status(401)
        return context.reply.send({statusCode: 401, error: true, …})
    }
    return next()
})
```

La branche `return next()` est ce qui garde `/internal/ping` public. Un
middleware bloque une requête en **n'appelant pas** `next()`.

### Les hooks sont observationnels

`onRequest` s'exécute avant la résolution de route et `onResponse` après la
chaîne de middleware — y compris pour les réponses `404`. Un hook ne peut pas
arrêter une requête ; utilisez un middleware pour cela.

### Composition via `scope.register`

`AnalyticsPlugin` porte le hook qui compte les visites et délègue la surface
HTTP à `AnalyticsRoutesPlugin`. Comme l'enfant est enregistré, pas scanné, il
existe exactement un point de montage.

### Identités stables et absence de double montage

Réenregistrer un plugin déjà monté (`app.register(TelemetryPlugin)` deux fois,
ou `app.register(AnalyticsPlugin)` deux fois) est un no-op. Les tests le
vérifient en contrôlant qu'une requête produit exactement une observation et une
visite.

### Journaux mémoire bornés

Les trois services plafonnent leur historique à 100 entrées. Cela garde la démo
déterministe et sûre en mémoire ; un déploiement réel persisterait ou exporterait
les observations.

## Tests

```bash
bun run test
```

Les 11 tests d'intégration montent tout sur une `Application` en mémoire :

- **Bridge** — `createApp()` synchronise `raiton.config.ts`, charge
  `source/artifacts.bridge.ts`, enregistre les plugins décorés et le contrôleur,
  puis monte le bridge.
- **Identité** — noms de métadonnées des plugins décorés et du plugin
  fonctionnel.
- **Télémétrie** — en-tête `x-telemetry`, requête observée avec son statut et son
  chemin, durée moyenne.
- **Analytics** — création en `201` avec les props exactes, compteurs du résumé,
  comptage des visites.
- **Validation** — `name` manquant rejeté sans rien enregistrer.
- **Montage par le bridge** — forme exacte du payload `/internal/ping`.
- **Pas de double montage** — un second `register` ne produit qu'une observation.
- **Journal d'événements** — ordre du plus récent au plus ancien, filtre `name`,
  nom vide ignoré, plafond `limit` avec `total` conservé, `400` pour `0`, `101`,
  `abc`, `1.5`.
- **Middleware bloquant** — enveloppe `401`, mauvais jeton, jeton exact, et la
  route `/internal/ping` non liée qui reste publique.
- **Observation des statuts** — `byStatus` compte les vrais codes
  `200`/`400`/`404`, le chemin `404` est journalisé, et l'en-tête est présent
  même sur un `404`.
- **Pas de visites dupliquées** — une requête, une visite après un second
  enregistrement.
- **Contrôleur** — payload exact de `/status`.

## Commandes utiles

```bash
bun raiton routes          # liste les routes enregistrées
bun raiton inspect --json  # plugins, hooks et DI dans le manifeste
bun raiton hooks list --json
bun raiton hooks check --json
```

## Dépannage

| Symptôme | Cause probable |
| --- | --- |
| Une route de plugin répond `404` | Le fichier ne se termine pas par `.plugin.ts` et n'est pas déclaré dans `artifacts.bridge.ts` |
| Un middleware bloque des routes non liées | `scope.use` est global au scope : filtrez le chemin et appelez `next()` |
| `x-telemetry` absent | Le plugin de télémétrie n'est pas monté, ou la réponse n'a pas traversé le pipeline |
| `limit must be an integer between 1 and 100` | Les valeurs de query sont des chaînes : passez un entier dans `1..100` |
| `401` sur `/internal/secure` | `x-internal-token` absent ou incorrect (attendu : `internal-demo-token`) |

## Étapes suivantes

- [`12-mcp`](../12-mcp) — exposer des outils via le Model Context Protocol.
- [`30-hooks`](../30-hooks) — hooks de contrôleur (`@Before`, `@Around`, …).
