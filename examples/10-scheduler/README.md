# 10 — Scheduler

Tâches planifiées et tâches nommées : cron, intervalle, timeout, file mémoire,
producteur HTTP, worker `consume` et contrôle à chaud.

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

La tâche `reports:generate` est déclarée avec :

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

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `POST` | `/api/reports` | Met `reports:generate` en file (`202`) |
| `POST` | `/api/reports/run` | Exécute `reports:generate` immédiatement (`201`) |
| `GET` | `/api/reports` | Rapports générés |
| `GET` | `/api/reports/runs` | Journal des exécutions de jobs |
| `GET` | `/api/scheduler/jobs` | État de tous les jobs |
| `GET` | `/api/scheduler/jobs/:name` | État d'un job |
| `POST` | `/api/scheduler/jobs/:name/pause` | Suspend un job |
| `POST` | `/api/scheduler/jobs/:name/resume` | Reprend un job |
| `POST` | `/api/scheduler/jobs/:name/trigger` | Déclenche un job nommé |

```bash
curl -X POST http://localhost:5720/api/reports \
  -H 'content-type: application/json' \
  -d '{"format":"detail"}'

curl http://localhost:5720/api/reports
curl http://localhost:5720/api/reports/runs
curl http://localhost:5720/api/scheduler/jobs
```

Après quelques millisecondes, le rapport apparaît dans `/api/reports/runs` avec
`trigger: "task"` et l'identifiant du job.

## Ce que montre l'exemple

- `@Scheduler()` : classe artifact `*.scheduler.ts` enregistrée par le scanner.
- `@Cron`, `@Every`, `@Timeout`, `@Task` : les quatre modes de déclenchement.
- `immediate: true` sur `@Every` : premier passage au démarrage.
- Tâche nommée dispatchable (`dispatch`) ou consommée depuis une file
  (`enqueue` + `consume`).
- `retries`, `retryDelay`, `timeout`, `concurrency` : options d'exécution.
- `SchedulerManager` : inspection (`getJobs`, `getJob`) et contrôle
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

- métadonnées des quatre jobs (type, cron, intervalle, délai, file) ;
- `dispatch` d'une tâche nommée sans serveur ;
- `enqueue` + worker `consume` après `start()` ;
- déclenchement immédiat de l'intervalle et calcul des prochains passages ;
- politique de retry avec une tâche qui échoue deux fois puis réussit ;
- routes HTTP : mise en file, liste, pause, reprise, trigger et `404` stable.

Le scheduler est arrêté et ses jobs sont annulés après chaque test pour ne
laisser ni timer ni consommateur actif.
