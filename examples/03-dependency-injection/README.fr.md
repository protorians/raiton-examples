# 03 — Dependency injection

[English](./README.md) | **Français**

Un contrôleur mince, un service métier, un dépôt en mémoire et un service
d'audit transversal : une chaîne d'injection complète avec des singletons, des
instances transient et des hooks de cycle de vie.

- Framework : `raiton` `6.20.1-beta.42`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5713`, préfixe global `/api`

## Lancer

```bash
bun install            # depuis la racine du dépôt
bun run dev:di         # depuis la racine du dépôt
# ou
cd examples/03-dependency-injection && bun run dev
```

Le serveur écoute sur **http://localhost:5713** avec le préfixe `/api`.

## Routes

| Méthode | Chemin | Handler | Description |
| --- | --- | --- | --- |
| `GET` | `/api/tasks` | `TasksController.list` | Liste, filtres optionnels `done` et `q` |
| `GET` | `/api/tasks/stats` | `stats` | Totaux et taux de complétion |
| `GET` | `/api/tasks/:id` | `getOne` | Une tâche ou `404 TASK_NOT_FOUND` |
| `POST` | `/api/tasks` | `create` | Ajout d'une tâche, `201` |
| `POST` | `/api/tasks/:id/complete` | `complete` | Transition à sens unique, `409` si déjà terminée |
| `PATCH` | `/api/tasks/:id` | `update` | Mise à jour partielle de `title` / `done` |
| `DELETE` | `/api/tasks/:id` | `remove` | `204`, sans corps |
| `GET` | `/api/audit` | `AuditController.list` | Dernières entrées d'audit, `limit` 1..100 |
| `GET` | `/api/diagnostics/lifetimes` | `DiagnosticsController.lifetimes` | Identités singleton vs transient |

## Contrat HTTP

### Tâches

Une tâche est `{"id":"<uuid-v4>","title":"…","done":false,"createdAt":"<ISO-8601>"}`.
Le stockage démarre vide ; comme le dépôt est un singleton à l'échelle du
processus, les tests le vident (ainsi que le journal d'audit) avant chaque
scénario.

| Requête | Statut | Corps |
| --- | ---: | --- |
| `POST /api/tasks {"title":"Écrire un exemple"}` | `201` | `{"statusCode":201,"data":{"id":"…","title":"Écrire un exemple","done":false,"createdAt":"…"}}` |
| `POST /api/tasks {"title":"  Écrire  "}` | `201` | le titre stocké est `Écrire` (trimé) |
| `POST /api/tasks {"title":"   "}` | `400` | `errorCode: "TITLE_REQUIRED"`, message `Le titre est obligatoire` |
| `POST /api/tasks {}` ou `{"title":42}` | `400` | `TITLE_REQUIRED` ; le handler ne s'exécute pas |
| `GET /api/tasks` | `200` | tableau ordonné par `createdAt` (ordre de création) |
| `GET /api/tasks?done=true` | `200` | uniquement les tâches terminées |
| `GET /api/tasks?done=false` | `200` | uniquement les tâches en attente |
| `GET /api/tasks?done=maybe` / `done=TRUE` / `done=` | `400` | `INVALID_DONE_FILTER`, message `done doit valoir true ou false` |
| `GET /api/tasks?q=%20RELIRE%20` | `200` | `q` est trimé, insensible à la casse, sous-chaîne de `title` |
| `GET /api/tasks?q=zzz` | `200` | `[]` |
| `GET /api/tasks?done=false&q=relire` | `200` | les filtres se combinent |
| `GET /api/tasks/stats` | `200` | `{"total":3,"done":1,"pending":2,"completionRate":33}` |
| `GET /api/tasks/stats` (stock vide) | `200` | `{"total":0,"done":0,"pending":0,"completionRate":0}` |
| `GET /api/tasks/inconnue` | `404` | `TASK_NOT_FOUND`, message `Tâche introuvable : inconnue` |
| `PATCH /api/tasks/:id {"done":true}` | `200` | tâche fusionnée, `done` inversé |
| `PATCH /api/tasks/:id {"title":"  Relire deux fois  "}` | `200` | titre trimé, autres champs préservés |
| `PATCH /api/tasks/:id {}` ou `{"unknown":"x"}` | `400` | `EMPTY_UPDATE`, message `Aucun champ à mettre à jour` |
| `PATCH /api/tasks/:id {"done":"true"}` | `400` | `INVALID_DONE_VALUE`, message `done doit être un booléen` |
| `PATCH /api/tasks/:id {"title":"   ","done":true}` | `400` | `TITLE_REQUIRED` ; rien n'est écrit |
| `PATCH /api/tasks/inconnue {"done":true}` | `404` | `TASK_NOT_FOUND` |
| `POST /api/tasks/:id/complete` | `200` | `{…,"done":true}` |
| `POST /api/tasks/:id/complete` (encore) | `409` | `TASK_ALREADY_DONE`, message `Tâche déjà terminée : <id>` |
| `POST /api/tasks/inconnue/complete` | `404` | `TASK_NOT_FOUND` |
| `DELETE /api/tasks/:id` | `204` | corps vide ; un second appel est `404` |

`completionRate` vaut `Math.round(done / total * 100)` ; 1 terminée sur 3 donne
`33`, 2 sur 3 donnent `67`.

### Audit

Chaque mutation (`create`, `update`, `complete`, `remove`) ajoute
`{"action":"<verbe>:<id>","at":"<ISO-8601>"}`. `GET /api/audit` renvoie les
entrées les plus récentes d'abord, plafonnées aux 20 dernières, tandis que
`total` compte toutes les entrées jamais enregistrées.

| Requête | Statut | Corps |
| --- | ---: | --- |
| `GET /api/audit` | `200` | `{"entries":[…20 max…],"total":n}` |
| `GET /api/audit?limit=2` | `200` | exactement 2 entrées, même `total` |
| `GET /api/audit?limit=100` | `200` | accepté, toujours au plus 20 entrées |
| `GET /api/audit?limit=2.5` | `200` | `parseInt` garde `2` |
| `GET /api/audit?limit=0` / `101` / `-1` / `abc` | `400` | `INVALID_AUDIT_LIMIT`, message `limit doit être un entier entre 1 et 100` |

Les validations échouées n'atteignent jamais le service : elles n'émettent
aucune entrée d'audit.

### Durées de vie

`GET /api/diagnostics/lifetimes` :

```json
{
  "singleton": {
    "sameInstance": true,
    "mounted": true,
    "initializedAt": "2026-…Z",
    "lifecycle": ["onInit", "onMount"]
  },
  "transient": {"sameInstance": false, "first": "…", "second": "…"}
}
```

## Essayer

```bash
curl -X POST http://localhost:5713/api/tasks \
  -H 'content-type: application/json' \
  -d '{"title":"Écrire un exemple"}'
# {"statusCode":201,"data":{"id":"…","title":"Écrire un exemple","done":false,"createdAt":"…"}}

curl http://localhost:5713/api/tasks
# [{"id":"…","title":"Écrire un exemple","done":false,"createdAt":"…"}]

curl 'http://localhost:5713/api/tasks?done=false&q=%C3%A9crire'
# [ …]

curl http://localhost:5713/api/tasks/stats
# {"total":1,"done":0,"pending":1,"completionRate":0}

ID=$(curl -s -X POST http://localhost:5713/api/tasks \
  -H 'content-type: application/json' -d '{"title":"Relire"}' | jq -r '.data.id')

curl -X POST "http://localhost:5713/api/tasks/$ID/complete"
# {…,"done":true}

curl -i -X POST "http://localhost:5713/api/tasks/$ID/complete"
# HTTP/1.1 409 Conflict

curl http://localhost:5713/api/audit?limit=2
# {"entries":[{"action":"completed:…","at":"…"},{"action":"created:…","at":"…"}],"total":2}

curl http://localhost:5713/api/diagnostics/lifetimes
# {"singleton":{…},"transient":{…}}
```

## Ce que montre l'exemple

- `source/main.ts` — bootstrap : `Application` depuis `raiton.config.ts`
  (port `5713`, préfixe `/api`) plus le plugin OpenAPI hors production.
- `source/tasks/tasks.repository.ts` — dépôt
  `@Injectable(LifetimeEnum.SINGLETON)` adossé à une `Map`. Il implémente
  `onInit`, `onMount` et `onUnmount`, et enregistre l'ordre des hooks dans
  `lifecycle` pour les tests.
- `source/tasks/tasks.service.ts` — service `@Injectable(SINGLETON)` recevant
  `@Inject(TasksRepository)` et `@Inject(AuditService)`. Il porte les règles
  métier et lève des erreurs de domaine (`TaskNotFoundError`,
  `TaskAlreadyDoneError`) qui ignorent tout d'HTTP.
- `source/tasks/audit.service.ts` — service transversal `SINGLETON`, plus
  récent d'abord, plafonné à 20 entrées récentes.
- `source/tasks/request-stamp.service.ts` — service `TRANSIENT` utilisé pour
  prouver qu'une nouvelle instance est résolue à chaque injection.
- `source/controllers/tasks.controller.ts` — dépend de `TasksService` via
  `@Inject`, parse les query strings, valide les corps (`readTitle`, `done`,
  `EMPTY_UPDATE`) et traduit les erreurs de domaine en `HttpException` avec des
  codes stables (`translate`).
- `source/controllers/audit.controller.ts` — valide `limit` au bord au lieu de
  la borner silencieusement.
- `source/controllers/diagnostics.controller.ts` — endpoint en lecture seule qui
  résout le conteneur deux fois par jeton de classe.
- `tests/di.test.ts` — 16 tests d'intégration ; le dépôt et le journal d'audit
  sont vidés avant chaque test.

## Concepts clés

### Injection par constructeur

`@Inject(Token)` sur un paramètre de constructeur indique au conteneur quel
jeton résoudre. Le contrôleur, le service et les dépendances des deux services
sont câblés sans factory manuelle.

### Durées de vie

- `SINGLETON` : une instance par conteneur, donc les données et les drapeaux de
  cycle de vie survivent entre les requêtes.
- `TRANSIENT` (le défaut de `@Injectable()` sans argument) : une instance
  neuve à chaque résolution, même deux fois dans une seule requête.

`Application.container.get<T>("Name")` et `Application.container.resolve(T)`
renvoient la même instance singleton ; les tests vérifient cette identité.

### Hooks de cycle de vie

Le conteneur appelle `onInit()` puis `onMount()` ; `onUnmount()` s'exécute à la
destruction du scope. Ce sont de simples méthodes — aucune interface à
implémenter.

### Erreurs de domaine versus HTTP

Les services lèvent `TaskNotFoundError` / `TaskAlreadyDoneError`. Le contrôleur
les traduit en `404 TASK_NOT_FOUND` / `409 TASK_ALREADY_DONE`, donc le service
reste réutilisable hors HTTP et le contrat d'API reste stable.

### Validation au bord

`@Query` et `@Body` renvoient des valeurs brutes. Les entrées absentes, vides ou
mal typées sont rejetées avant le service (et le journal d'audit) :
`TITLE_REQUIRED`, `INVALID_DONE_FILTER`, `INVALID_DONE_VALUE`, `EMPTY_UPDATE`.

## Tests

```bash
bun run test
```

La suite est volontairement granulaire :

- **Conteneur** — identité du singleton via les deux APIs, ordre du cycle de
  vie, unicité des transient (dont deux résolutions dans une requête), payload
  de diagnostics.
- **Création et lectures** — payload `201` exact et jeu de clés, horodatage ISO,
  trim, variantes de `TITLE_REQUIRED` sans écriture ni entrée d'audit, ordre de
  la liste, article exact, `TASK_NOT_FOUND`.
- **Filtres et stats** — `done=true/false`, `q` trimé et insensible à la casse,
  filtres combinés, `INVALID_DONE_FILTER` sur `maybe` / `TRUE` / vide, stats
  vides, arrondis 33 % et 67 %.
- **Mises à jour** — `PATCH` fusionné, trim des espaces, `EMPTY_UPDATE`,
  `INVALID_DONE_VALUE`, titre vide, aucune écriture partielle.
- **Complétion et suppression** — complétion unique avec `409` et son message,
  `204` puis `404`, stats après suppression.
- **Audit** — ordre antéchronologique sur cinq mutations, plafond de 20 entrées
  sur 25 actions, bornes de `limit` (`0`, `101`, `-1`, `abc`, `2.5`).

## Commandes utiles

```bash
bun raiton routes         # liste les routes compilées
bun raiton inspect --json # inspecte les artefacts et métadonnées d'injection
bun raiton doctor         # vérifie la configuration du projet
```

## Étapes suivantes

- [`04-validation-contracts`](../04-validation-contracts) — déclarer les mêmes
  règles en contrats runtime au lieu de vérifications manuelles.
- [`05-middleware-guards`](../05-middleware-guards) — déplacer les
  préoccupations transverses dans des middlewares et des guards.
