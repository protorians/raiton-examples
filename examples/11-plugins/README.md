# 11 — Plugins

Plugins décorés, hooks de cycle de vie, middleware global, routes propres et
composition de scopes avec un sous-plugin.

## Lancer l'exemple

```bash
bun run dev:plugins
```

Serveur : **http://localhost:5721**, préfixe `/api`.

Deux plugins sont découverts par le scanner grâce au suffixe `.plugin.ts` :
`TelemetryPlugin` et `AnalyticsPlugin`. Un troisième, `internalPlugin`, est
enregistré explicitement dans `main.ts`.

## Plugins et routes

| Plugin | Origine | Effets |
| --- | --- | --- |
| `TelemetryPlugin` | Scan `*.plugin.ts` | Hooks `onRequest`/`onResponse`, middleware `x-telemetry`, route `/telemetry/summary` |
| `AnalyticsPlugin` | Scan `*.plugin.ts` | Hook `onRequest` + sous-plugin `AnalyticsRoutesPlugin` |
| `AnalyticsRoutesPlugin` | `scope.register()` | Routes `/analytics/summary` et `/analytics/events` |
| `internalPlugin` | `app.register()` dans `main.ts` | Route `/internal/ping` |

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/status` | Route contrôleur, observée par la télémétrie |
| `GET` | `/api/telemetry/summary` | Total, durée moyenne, statuts et dernières requêtes |
| `GET` | `/api/analytics/summary` | Visites et événements analytics |
| `POST` | `/api/analytics/events` | Enregistre `{name, props}` |
| `GET` | `/api/internal/ping` | Route du plugin enregistré explicitement |

```bash
curl -i http://localhost:5721/api/status
curl http://localhost:5721/api/telemetry/summary

curl -X POST http://localhost:5721/api/analytics/events \
  -H 'content-type: application/json' \
  -d '{"name":"signup","props":{"plan":"pro"}}'
curl http://localhost:5721/api/analytics/summary
```

La réponse de `/api/status` porte l'en-tête `x-telemetry: on`, ajouté par le
middleware du plugin. Les hooks enregistrent la requête dans
`TelemetryService`, injecté comme n'importe quel service.

## Ce que montre l'exemple

- `@Plugin({name})` : classe singleton injectable, découverte par le suffixe
  `.plugin.ts`, montée automatiquement au boot.
- `setup(scope)` : point d'entrée unique du plugin.
- `scope.addHook("onRequest" | "onResponse")` : hooks globaux de cycle de vie.
- `scope.use(middleware)` : middleware partagé par tout le scope.
- `scope.get(path, handler)` et `scope.route(method, path, handler)` : routes
  déclaratives. `PluginScope` n'expose un raccourci que pour `GET` ; utilisez
  `HttpMethod` pour les autres verbes.
- `scope.register(SousPlugin)` : scope enfant qui partage routeur, middlewares
  et hooks avec le parent.
- `definePlugin(setup, name)` : plugin fonctionnel pour les cas simples.
- `app.register(...)` : montage explicite, en plus du scan.
- Identité stable : réenregistrer un plugin déjà monté est un no-op.

## Organisation

```text
source/
├── plugins/
│   ├── telemetry.plugin.ts     # auto-découvert
│   ├── analytics.plugin.ts     # auto-découvert, compose un enfant
│   └── internal-routes.ts      # enregistré explicitement
├── analytics/
│   ├── analytics.service.ts
│   └── analytics-routes.ts     # sous-plugin, pas de suffixe .plugin
├── telemetry/
│   └── telemetry.service.ts
└── controllers/
    └── status.controller.ts
```

Le fichier `analytics-routes.ts` n'utilise volontairement pas le suffixe
`.plugin.ts` : il est monté uniquement par `AnalyticsPlugin`, ce qui évite un
double montage et illustre la composition explicite.

## Hooks et middleware

```ts
@Plugin({name: "telemetry"})
export class TelemetryPlugin {
  constructor(@Inject(TelemetryService) private readonly telemetry: TelemetryService) {}

  setup(scope: PluginScope) {
    scope.addHook("onRequest", (context) => this.telemetry.begin(context))
    scope.addHook("onResponse", (context) => this.telemetry.finish(context))
    scope.use(async ({context, next}) => {
      context.state.telemetry = true
      await next()
      context.reply.header("x-telemetry", "on")
    })
    scope.get("/telemetry/summary", () => this.telemetry.summary())
  }
}
```

`onRequest` s'exécute avant la résolution de route et `onResponse` après la
chaîne de middleware. Un hook ne bloque pas la requête : pour arrêter le
traitement, utilisez un middleware et n'appelez pas `next()`.

## Tests

```bash
bun run test
```

Les tests montent les plugins sur une `Application` en mémoire et vérifient :

- identités stables des plugins et du plugin fonctionnel ;
- hooks + middleware + route du plugin de télémétrie ;
- routes du sous-plugin analytics et validation du corps ;
- route d'un plugin enregistré explicitement ;
- absence de double montage (un seul hook exécuté).
