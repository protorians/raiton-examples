# 10 — Scheduler

[English](./README.md) | **Français**

Tâches planifiées et tâches nommées : cron, intervalle, timeout, file mémoire,
producteur HTTP, worker `consume` et contrôle à chaud.

- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5720`, préfixe global `/api`

## Lancer l'exemple

```bash
bun run dev:scheduler
```

Serveur : **http://localhost:5720**, préfixe `/api`.

Le scheduler démarre automatiquement après l'ouverture du serveur HTTP. Le
backend par défaut est une **file mémoire** : aucun Redis ni RabbitMQ n'est
nécessaire.

## Jobs déclarés

`source/schedulers/maintenance.scheduler.ts` déclare un artifact découvert au
boot :

| Décorateur | Nom | Déclenchement |
| --- | --- | --- |
| `@Cron("0 3 * * *")` | `maintenance:daily-cleanup` | Chaque jour à 03:00, fuseau `Europe/Paris` |
| `@Every("30s", {immediate: true})` | `maintenance:heartbeat` | Immédiatement, puis toutes les 30 s |
| `@Timeout("10s")` | `maintenance:warmup` | Une seule fois, 10 s après le démarrage |
| `@Task("reports:generate")` | `reports:generate` | À la demande ou via la file `reports` |

La tâche est déclarée avec :

```ts
@Task("reports:generate", {
  queue: "reports",
  consume: true,
  concurrency: 2,
  retries: 2,
  retryDelay: 100,
  timeout: 5_000,
})
```

`consume: true` démarre un worker dans le processus. `SchedulerManager.enqueue`
pousse un message dans la file ; `dispatch` exécute le handler directement.

## Contrat HTTP

| Méthode | Chemin | Succès | Erreurs |
| --- | --- | --- | --- |
| `POST` | `/api/reports` | `202` `{data: {id, name, queue, trigger, scheduledAt}}` | `400 INVALID_REPORT_FORMAT` |
| `POST` | `/api/reports/run` | `201` `{data: report}` (dispatch synchrone) | `400 INVALID_REPORT_FORMAT` |
| `GET` | `/api/reports` | `200` `{reports}`, plus récents d'abord, plafond 50 | — |
| `GET` | `/api/reports/runs` | `200` `{runs, total, filter}`, plus récents d'abord, plafond 100 | `400 INVALID_RUN_LIMIT` |
| `GET` | `/api/reports/:id` | `200` rapport | `404 REPORT_NOT_FOUND` |
| `DELETE` | `/api/reports/:id` | `200` `{deleted: true, id}` | `404 REPORT_NOT_FOUND` |
| `GET` | `/api/scheduler/jobs` | `200` `{jobs: [...]}` | — |
| `GET` | `/api/scheduler/jobs/:name` | `200` état du job | `404 JOB_NOT_FOUND` |
| `POST` | `/api/scheduler/jobs/:name/pause` | `200` `{paused: true, job}` | `404 JOB_NOT_FOUND` |
| `POST` | `/api/scheduler/jobs/:name/resume` | `200` `{paused: false, job}` | `404 JOB_NOT_FOUND` |
| `POST` | `/api/scheduler/jobs/:name/trigger` | `200` `{job, result}` (`result: null` pour un handler void) | `400 INVALID_REPORT_FORMAT`, `404 JOB_NOT_FOUND` |
| `DELETE` | `/api/scheduler/jobs/:name` | `200` `{cancelled: true, name, job: null}` | `404 JOB_NOT_FOUND` |

### État d'un job

`GET /api/scheduler/jobs/:name` renvoie l'instantané du manager ; un job qui n'a
jamais tourné omet `lastRun` / `lastError` :

```json
{
  "name": "reports:generate",
  "type": "task",
  "queue": "reports",
  "running": 0,
  "runCount": 0,
  "failCount": 0,
  "paused": false,
  "enabled": true
}
```

| Champ | Signification |
| --- | --- |
| `type` | `cron`, `interval`, `timeout` ou `task` |
| `queue` | File logique (du job, ou `default`) |
| `running` | Exécutions en cours |
| `runCount` | Incrémenté une fois par série de tentatives |
| `failCount` | Incrémenté quand la série se termine en échec |
| `paused` / `enabled` | `pause` passe `paused` à vrai et laisse `enabled: true` ; `cancel` retire le job |
| `lastRun` / `nextRun` | Dates (chaînes ISO en HTTP réel) ; absentes tant qu'elles ne s'appliquent pas |

### Filtrage du journal

`GET /api/reports/runs` accepte deux paramètres de requête :

| Paramètre | Règle | Échec |
| --- | --- | --- |
| `job` | Nom de job optionnel ; une valeur vide ou blanche est ignorée (pas de filtre) | — |
| `limit` | Entier `1..100` ; plafonne la page | `400 INVALID_RUN_LIMIT` (`limit doit être un entier entre 1 et 100`) |

`total` compte toutes les entrées correspondant à `job` **avant** `limit`, ce qui
permet au client de savoir qu'il reste des exécutions. `filter` renvoie le filtre
appliqué ou `null`.

### Cas limites

| Situation | Comportement observé |
| --- | --- |
| `format` inconnu | `400 INVALID_REPORT_FORMAT` à la mise en file, au run et au trigger ; rien n'est stocké ni mis en file |
| Tâche mise en file | `trigger: "task"`, `queue: "reports"` ; le worker stocke le rapport avec l'id d'invocation comme `taskId` |
| `POST /reports/run` | `dispatch` synchrone, `201` avec le rapport ; `runCount` augmente |
| Dispatch concurrent d'une tâche en cours | `singleton` est le défaut : le second appel résout `undefined` et n'incrémente pas `runCount` |
| Tâche en échec | Réessayée `retries` fois, puis l'erreur est relayée ; `runCount: 1`, `failCount: 1`, `lastError` renseigné, job toujours activé |
| Pause | Stoppe le déclenchement, conserve l'enregistrement (`enabled: true`) |
| Cancel | Retire le job : `404` à la lecture suivante, au second DELETE ou au trigger |
| `trigger` d'un job void | `result: null` dans la réponse |
| Plafonds de stockage | 50 rapports et 100 entrées de journal, les plus anciens évincés |

## Essayer

```bash
BASE=http://localhost:5720/api

# Mise en file (202) puis observation du worker
curl -s -X POST $BASE/reports -H 'content-type: application/json' -d '{"format":"detail"}'
curl -s $BASE/reports
curl -s $BASE/reports/runs

# Génération synchrone (201)
curl -s -X POST $BASE/reports/run -H 'content-type: application/json' -d '{"format":"summary"}'

# Filtre et plafond du journal
curl -s "$BASE/reports/runs?job=reports:generate&limit=1"
# → {"runs":[…],"total":2,"filter":"reports:generate"}

# Contrôle des jobs
curl -s $BASE/scheduler/jobs
curl -s $BASE/scheduler/jobs/reports:generate
curl -s -X POST $BASE/scheduler/jobs/reports:generate/pause
curl -s -X POST $BASE/scheduler/jobs/reports:generate/resume
curl -s -X POST $BASE/scheduler/jobs/reports:generate/trigger \
  -H 'content-type: application/json' -d '{"format":"detail"}'
curl -s -X DELETE $BASE/scheduler/jobs/maintenance:warmup
# → {"cancelled":true,"name":"maintenance:warmup","job":null}
```

Après quelques millisecondes, le rapport apparaît dans `/api/reports/runs` avec
`trigger: "task"` et l'identifiant du job.

## Ce que montre l'exemple

| Fichier | Rôle |
| --- | --- |
| `source/schedulers/maintenance.scheduler.ts` | Artifact `@Scheduler` avec `@Cron`, `@Every`, `@Timeout` et `@Task` (`consume`, `concurrency`, `retries`, `retryDelay`, `timeout`) |
| `source/reports/reports.service.ts` | Singleton mémoire : `generate`, `find`, `remove`, `list`, `recordRun`, `runLog`, `clear` (plafonds 50 / 100) |
| `source/reports/report.types.ts` | `ReportFormat`, `Report`, `RunEntry` |
| `source/controllers/scheduler.controller.ts` | `ReportsController` (enqueue, run, liste, journal filtré, lecture, suppression) et `SchedulerController` (jobs, pause, resume, trigger, cancel) ; `readFormat`, `readLimit`, `readFilter` |
| `source/main.ts` | Démarre l'`Application` ; le scheduler démarre avec le runtime |
| `tests/scheduler.test.ts` | 13 tests via `SchedulerManager` et `Application.handle` |

Points clés :

- `@Scheduler()` : classe artifact `*.scheduler.ts` enregistrée par le scanner.
- `@Cron`, `@Every`, `@Timeout`, `@Task` : les quatre modes de déclenchement.
- `immediate: true` sur `@Every` : premier passage au démarrage.
- Tâche nommée dispatchable (`dispatch`) ou consommée depuis une file
  (`enqueue` + `consume`).
- `retries`, `retryDelay`, `timeout`, `concurrency` : options d'exécution.
- `SchedulerManager` : inspection (`getJobs`, `getJob`, `has`) et contrôle
  (`pause`, `resume`, `trigger`, `cancel`).
- Injection : le scheduler résout `ReportsService` comme n'importe quel
  service, et les contrôleurs HTTP partagent le même singleton.
- `TaskContextInterface` : `id`, `name`, `queue`, `payload`, `trigger`,
  `attempt`, dates et référence au scheduler.

## Configuration et backends

La configuration par défaut convient à l'exemple :

```ts
SchedulerManager.current.configure({
  enabled: true,
  timezone: "UTC",
  defaultQueue: "default",
  maxConcurrentJobs: 100,
})
```

Pour un backend durable, enregistrez-le et mappez la file :

```ts
SchedulerManager.current.registerBackend("redis", new RedisQueueBackend({
  url: process.env.RAITON_REDIS_URL!,
}))
SchedulerManager.current.mapQueue("reports", "redis")
```

Les paquets `redis` et `amqplib` ne sont chargés qu'à la première connexion.
La file mémoire est **locale au processus** : un redémarrage perd les messages
en attente. Un worker sans HTTP peut être lancé avec `bun raiton start --worker`
dans un déploiement dédié.

## Tests

```bash
bun run test
```

Les tests compilent le scheduler et utilisent `SchedulerManager` directement :

| Test | Ce qu'il fige |
| --- | --- |
| Métadonnées | les quatre jobs avec type, cron, intervalle, délai et file |
| `dispatch` | exécution directe sans serveur, rapport et entrée de journal |
| `enqueue` + worker | consommée après `start()`, corrélation `taskId` |
| Intervalle / cron | heartbeat immédiat, dates `nextRun`, cron non exécuté |
| Retry réussi | deux échecs puis succès : `runCount: 1`, `failCount: 0` |
| Forme de l'état | instantané exact, pause conserve `enabled`, `lastRun` après un dispatch |
| Cancel | `{cancelled, name, job: null}`, `404` ensuite, absent de la liste |
| Filtrage du journal | `job`, `limit`, `total` avant limite, filtre blanc ignoré, `400 INVALID_RUN_LIMIT` pour `0`, `101`, `abc`, `1.5` |
| Singleton | le second dispatch concurrent résout `undefined`, `runCount: 1` |
| Échec | erreur relayée après 2 tentatives, `failCount: 1`, `lastError` renseigné |
| File et contrôle HTTP | enqueue `202`, liste, pause/resume, trigger, `404 JOB_NOT_FOUND` |
| Charge utile du trigger | corps transmis, format invalide `400` |
| CRUD des rapports | validation du format, lecture, suppression, `404 REPORT_NOT_FOUND` |

Le scheduler est arrêté et ses jobs sont annulés après chaque test pour ne
laisser ni timer ni consommateur actif.

## Étapes suivantes

- [`11-plugins`](../11-plugins) : scopes de plugins, hooks et middlewares.
- [`09-events`](../09-events) : contrats d'événements versionnés et abonnés.
- [`14-queues`](../14-queues) : files de jobs dédiées avec processors.
