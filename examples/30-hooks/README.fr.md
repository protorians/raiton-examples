# 30 — Hooks

[English](./README.md) | **Français**

Les hooks Raiton existent en deux familles : les hooks de cycle de vie
(`onRequest`, `onResponse`, …) qui enveloppent chaque requête, et les hooks
d'artefacts (`Before`, `Around`, `After`, `OnError`) qui observent une méthode
d'une classe `@Hookable` sans modifier ses arguments ni son résultat.

- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5730`, préfixe global `/api`

## Lancer

```bash
bun install
bun run dev:hooks
# http://localhost:5730/api/welcome/Ada
```

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/welcome/:name` | Salutation observée par les deux classes de hooks |
| `GET` | `/api/welcome/error/boom` | `400` observé par `OnError` |
| `GET` | `/api/welcome/silent/:name` | Méthode exclue de `@Hookable({include})` |

```bash
curl http://localhost:5730/api/welcome/Ada
curl -i http://localhost:5730/api/welcome/error/boom
curl http://localhost:5730/api/welcome/silent/Grace
```

## Contrat HTTP

| Requête | Statut | Corps | Phases de hooks |
| --- | ---: | --- | --- |
| `GET /api/welcome/Ada` | `200` | `{"message":"Bonjour Ada"}` | `Before` ×2, `Around` ×2, `After` ×2 |
| `GET /api/welcome/error/boom` | `400` | `{"error":true,"errorCode":"DEMO_HOOK_FAILURE",…}` | `Before`, `Around`, `OnError` ×2 |
| `GET /api/welcome/silent/Grace` | `200` | `{"message":"Silencieux Grace"}` | aucune |
| `GET /api/nope` | `404` | `{"code":"NOT_FOUND",…}` | aucune (cycle de vie seulement) |
| `POST /api/welcome/Ada` | `405` | `allowed: ["GET"]` | aucune (cycle de vie seulement) |

Le corps `400` de `fail` est l'enveloppe standard du routeur, produite par
`HttpException("Échec simulé pour le hook OnError", 400, "DEMO_HOOK_FAILURE")` :

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "DEMO_HOOK_FAILURE",
  "errorCode": "DEMO_HOOK_FAILURE",
  "statusCode": 400,
  "message": "Échec simulé pour le hook OnError",
  "docsUrl": "…",
  "hint": "…",
  "requestId": "…"
}
```

## Ordre d'exécution

Deux classes observent `WelcomeController` :

- `WelcomeHook` — `@HookFor(WelcomeController, {priority: 10})`, quatre phases
  sur `greet` et trois sur `fail`.
- `PriorityHook` — `@HookFor(WelcomeController)` avec des priorités par phase
  (`@Before("greet", {priority: 20})`, `@Around("greet", {priority: -20})`, …).
  Une priorité de phase l'emporte toujours sur le défaut de `@HookFor`.

```text
Before   priorité croissante       10 WelcomeHook → 20 PriorityHook
  Around priorité croissante       -20 PriorityHook (le plus externe) → 10 WelcomeHook
    méthode
  After  priorité décroissante     10 WelcomeHook → -20 PriorityHook
OnError  priorité croissante       -20 PriorityHook → 10 WelcomeHook
```

Séquence observée pour `GET /api/welcome/Ada` :

```text
lifecycle:onRequest
hook:before                  (WelcomeHook, 10)
hook:priority:before:late    (PriorityHook, 20)
hook:priority:around:outer:start
hook:around:start
handler
hook:around:end
hook:priority:around:outer:end
hook:after
hook:priority:after:late
lifecycle:onResponse
```

Pour `GET /api/welcome/error/boom`, le `finally` de chaque `Around` s'exécute
encore et les deux `OnError` voient l'erreur avant qu'elle ne soit relancée :

```text
lifecycle:onRequest
hook:before:fail
hook:around:fail:start
handler:fail
hook:around:fail:end
hook:priority:error:early   (PriorityHook, -20)
hook:error                  (WelcomeHook, 10)
lifecycle:onResponse
```

## Contrat des hooks d'artefacts

| Règle | Comportement |
| --- | --- |
| `Before` / `After` | Ne peuvent pas interrompre la méthode ni remplacer `ctx.args` ou le résultat |
| `Around` | Doit appeler `next()` exactement une fois ; `0` ou `2` appels lèvent `HOOK_AROUND_INVALID` |
| `OnError` | Observe l'erreur, peut la remplacer en levant, ne l'absorbe pas ici |
| `include` | Une déclaration sur une méthode hors `include` est ignorée silencieusement (sans diagnostic) |
| Doublon | Une déclaration par `(hook, cible, méthode, phase)` ; la dernière remplace la première et conserve sa position d'origine |
| Politique d'erreur | `exceptionPolicy` se résout phase → hook → méthode cible → cible (ici `propagate` partout) |

`chainFor(WelcomeController, "greet")` retourne la chaîne compilée avec `before`,
`around`, `after` et `errors` déjà dans l'ordre d'exécution : c'est le moyen le
plus direct de vérifier les priorités sans exécuter de requête.

## Manifeste et diagnostics

`app.artifactHooks.manifest()` retourne une entrée par déclaration montée :

```json
{
  "hook": "WelcomeHook",
  "target": "WelcomeController",
  "method": "greet",
  "phase": "before",
  "priority": 10,
  "exceptionPolicy": "propagate",
  "origin": "scan"
}
```

`file`, `package` et `module` ne sont ajoutés que si le hook est monté depuis un
chemin du scanner ou un paquet. Le manifeste est trié par cible, méthode, phase
puis priorité **croissante** ; l'ordre d'exécution des `After` est l'inverse de
cette liste.

`app.artifactHooks.diagnosticsList()` collecte des codes stables au lieu de faire
échouer le démarrage. `HOOK_TARGET_NOT_HOOKABLE` (sévérité `error`) se déclenche
quand `@HookFor()` vise une classe sans `@Hookable()` :

```json
{
  "code": "HOOK_TARGET_NOT_HOOKABLE",
  "severity": "error",
  "message": "@HookFor(PlainService) cannot be mounted because PlainService is not decorated with @Hookable()",
  "action": "Decorate the target class with @Hookable() or remove the @HookFor() hook.",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/hooks/",
  "target": "PlainService",
  "origin": "scan"
}
```

Autres codes : `HOOK_METHOD_UNKNOWN`, `HOOK_METHOD_UNSUPPORTED`,
`HOOK_TARGET_NOT_MOUNTED`, `HOOK_DUPLICATE`, `HOOK_PRIORITY_INVALID`,
`HOOK_AROUND_INVALID`, `HOOK_HOOKABLE_METHOD_INVALID`.

## Ce que montre l'exemple

- `source/controllers/welcome.controller.ts` — `@Controllable("/welcome")` et
  `@Hookable({include: ["greet", "fail"], exceptionPolicy: "propagate"})`.
  `silent` est une route normale qui reste hors de la surface des hooks ; le
  contrôleur ne référence aucun hook.
- `source/hooks/welcome.hook.ts` — une classe, les quatre phases, priorité de
  classe `10` ; `Around` utilise `try/finally` pour tracer la fin même en échec.
- `source/hooks/priority.hook.ts` — seconde classe sur la même cible : priorités
  explicites par phase, `Around` le plus externe, `OnError` exécuté avant celui
  de priorité `10`, et un `@Before("silent")` éliminé par le filtre `include`.
- `source/plugins/lifecycle-audit.plugin.ts` — `@Plugin` appelant
  `scope.addHook("onRequest")` et `"onResponse"` ; contrairement aux hooks
  d'artefacts, ils s'exécutent aussi pour les 404/405 et lisent
  `context.state.responseStatus`.
- `source/audit/hook-audit.service.ts` — journal singleton (`record`, `trail`,
  `phases`, `clear`) injecté dans les hooks, le plugin et le contrôleur : un seul
  tableau ordonné prouve toute la séquence.
- `tests/hooks.test.ts` — 10 tests via `Application.handle` : tableaux exacts de
  phases, ordre de la chaîne compilée, champs du manifeste, remplacement d'un
  doublon, exclusion, diagnostic et observation d'un 404/405.

## Concepts clés

### Observateur, pas adversaire

Un hook d'artefact n'enveloppe pas la valeur de retour : `After` reçoit
`(ctx, result)` et `ctx.result` reste la source canonique. Rien ne peut réécrire
ce que le client voit, ce qui maintient l'autorisation et les invariants métier
dans le handler.

### La compilation a lieu une fois

`app.artifactHooks.mountHookClass()` enregistre les déclarations et `apply()`
compile leurs chaînes ; `compileController()` construit ensuite la route avec une
référence à la chaîne. Les hooks sont donc résolus au démarrage, pas à chaque
requête, et le HMR met à jour la chaîne en place sans réenregistrer les routes.

### Cycle de vie ou artefact

Les hooks de cycle de vie vivent sur un `PluginScope`, entourent le routage et
voient toutes les requêtes (404, 405, erreurs). Les hooks d'artefacts sont liés à
une classe et une méthode, et n'existent que si la classe est montée et
`@Hookable`.

### Imbrication des `Around`

Les `Around` forment une pile de middleware ordonnée par priorité croissante : le
plus petit commence en premier et finit en dernier. `next` étant distribué via un
curseur d'index, un double appel (ou un appel après déroulement) lève
`HOOK_AROUND_INVALID` au lieu d'exécuter deux fois le handler.

### Ce que voit un hook de cycle de vie

`context.req.method` est toujours renseigné ; `context.state.responseStatus` ne
l'est qu'une fois la réponse résolue par le routeur. Pour un 404 du framework levé
avant tout handler, le hook `onResponse` de cet exemple enregistre donc encore
`200` — le statut HTTP reçu par le client reste `404`. Lire directement l'objet de
réponse si le statut exact compte.

## Tests

```bash
bun run test
```

- **Ordre simple** — tableau exact de sept phases pour `greet`, arguments et
  résultat observés par `Before` et `After`.
- **Priorités** — tableau exact de onze phases, plus l'ordre d'exécution de
  `chain.before/around/after` pour deux classes.
- **Erreurs** — tableau exact de huit phases, enveloppe `400` et
  `DEMO_HOOK_FAILURE`.
- **Manifeste** — une entrée par déclaration, champs exacts de `greet:before`,
  listes de priorités par phase.
- **Doublons** — le second `@Before("greet")` d'une classe remplace le premier,
  sans diagnostic.
- **Exclusion** — la route `silent` fonctionne, n'enregistre aucune phase de
  hook, et n'apparaît ni dans `methodsFor()` ni dans le manifeste.
- **Diagnostics** — `HOOK_TARGET_NOT_HOOKABLE` avec son message, son action, sa
  cible et son origine.
- **404** — uniquement les phases de cycle de vie, enveloppe `NOT_FOUND`.
- **405** — `POST /api/welcome/Ada` répond `405` avec `allowed: ["GET"]` et
  n'enregistre toujours que les deux phases de cycle de vie.

## Commandes utiles

```bash
bun run test
bun raiton hooks list --json
bun raiton hooks check --json
```

Voir aussi : [`29-kits`](../29-kits) pour le code que ces hooks observent.
