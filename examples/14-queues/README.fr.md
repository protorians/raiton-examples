# 14 — Queues

[English](./README.md) | **Français**

Files de jobs avec processors décorés, workers, retries, événements de worker et
routes d'exploitation. Le backend par défaut est **mémoire** : aucun Redis n'est
requis.

- Framework : `raiton` `6.20.1-beta.42`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5724`, préfixe global `/api`

```bash
bun install            # depuis la racine du dépôt
bun run dev:queues     # depuis la racine du dépôt
# ou
cd examples/14-queues && bun run dev
```

`raiton.config.ts` active `bull` sans `connection` : le manager sélectionne le
backend mémoire, qui implémente le même contrat que l'adaptateur BullMQ.

## Processors

| Processor | File | Jobs | Événements |
| --- | --- | --- | --- |
| `EmailProcessor` | `emails` (concurrency 2) | `send-welcome`, `send-receipt` | `completed`, `failed` |
| `ReportProcessor` | `reports` (concurrency 1) | `build-report` | `failed` |

`EmailProcessor` stocke un email factice par job (`template` = `welcome` ou
`receipt:<amount>`) et ajoute chaque événement de worker à
`EmailService.eventLog()` (du plus récent au plus ancien, plafonné à 100).
`ReportProcessor` lève une exception quand le payload contient `fail: true`, ce
qui permet d'observer les retries puis l'état `failed`.

> **Contournement bêta** : dans la version épinglée, les décorateurs de méthode
> s'exécutent avant le décorateur de classe qui crée les métadonnées. Un bloc
> `static` initialise donc `QUEUE_PROCESSOR_METADATA` sur le constructeur et le
> prototype avant `@Process`. Retirez-le quand le framework corrige l'ordre
> d'initialisation.

## Contrat HTTP

| Méthode | Chemin | Succès | Erreurs |
| --- | --- | --- | --- |
| `POST` | `/api/signups` | `202` `{statusCode, data: {userId, email, name, job}}` | `400 SIGNUP_INVALID` |
| `POST` | `/api/receipts` | `202` `{statusCode, data: {id, name, queue, status}}` | `400 RECEIPT_INVALID` |
| `POST` | `/api/reports` | `202` `{statusCode, data: {id, name, queue, status}}` | — |
| `GET` | `/api/reports` | `200` `{reports: [...], failures: [...]}` | — |
| `GET` | `/api/queues` | `200` `{queues: [{name, config}]}` | — |
| `GET` | `/api/queues/health` | `200` `{status, enabled, running, backend, queues, processors}` | — |
| `GET` | `/api/queues/:name/counts` | `200` objet de compteurs | `404 QUEUE_NOT_FOUND` |
| `GET` | `/api/queues/:name/jobs?status=` | `200` `{jobs: [...]}` | `404 QUEUE_NOT_FOUND`, `400 QUEUE_STATUS_INVALID` |
| `GET` | `/api/queues/:name/jobs/:id` | `200` job | `404 QUEUE_NOT_FOUND`, `404 JOB_NOT_FOUND` |
| `POST` | `/api/queues/:name/jobs/:id/retry` | `200` `{retried: true, id}` | `404 JOB_NOT_FOUND`, `409 JOB_NOT_RETRYABLE` |
| `DELETE` | `/api/queues/:name/jobs/:id` | `200` `{removed: true, id}` | `404 JOB_NOT_FOUND` |
| `POST` | `/api/queues/:name/pause` | `200` `{paused: true}` | `404 QUEUE_NOT_FOUND` |
| `POST` | `/api/queues/:name/resume` | `200` `{paused: false}` | `404 QUEUE_NOT_FOUND` |
| `POST` | `/api/queues/:name/drain` | `200` `{drained: true, counts}` | `404 QUEUE_NOT_FOUND` |

Seules `emails` et `reports` sont connues : tout autre `:name` répond
`404 QUEUE_NOT_FOUND`. Les erreurs utilisent l'enveloppe standard Raiton
(`{statusCode, errorCode, message, …}`), jamais un 200 avec une liste vide.

### Validation des payloads

| Producteur | Règle | Échec |
| --- | --- | --- |
| `POST /signups` | `email` conforme à `x@y.z`, `name` de 2 à 80 caractères (les deux rognés) | `400 SIGNUP_INVALID`, rien n'est enfilé |
| `POST /receipts` | `email` non vide, `amount` fini et `> 0` (nombres ou chaînes numériques) | `400 RECEIPT_INVALID`, rien n'est enfilé |
| `GET /queues/:name/jobs` | `status` vaut `waiting`, `delayed`, `active`, `completed`, `failed`, `paused`, `stalled` ou `unknown` ; une valeur vide signifie « pas de filtre » | `400 QUEUE_STATUS_INVALID` |

### Forme d'un job

```json
{
  "id": "welcome:2f0c…",
  "name": "send-welcome",
  "queue": "emails",
  "data": {"userId": "2f0c…", "email": "ada@example.com", "name": "Ada"},
  "status": "completed",
  "progress": 100,
  "attemptsMade": 1,
  "timestamp": 1767225600000,
  "opts": {"jobId": "welcome:2f0c…", "attempts": 3, "backoff": {"type": "fixed", "delay": 50}},
  "returnValue": {"emailId": "…", "userId": "2f0c…"}
}
```

Les compteurs exposent toujours les mêmes clés : `waiting`, `delayed`, `active`,
`completed`, `failed`, `paused`, `stalled`.

## Options de job utilisées ici

| Producteur | `jobId` | `attempts` | `backoff` | `metadata` |
| --- | --- | --- | --- | --- |
| `SignupService` | `welcome:<userId>` | `3` | fixed 50 ms | `{source: "signup"}` |
| `ReceiptsController` | `receipt:<userId>` | `2` | fixed 10 ms | — |
| `ReportsQueueController` | généré | `2` | fixed 10 ms | — |

Un `jobId` stable rend les producteurs idempotents : reposter le même utilisateur
renvoie le job existant (même terminé) et le worker n'est pas rappelé. Pour un job
en échec, `attempts: 2` signifie la première exécution plus deux retries :
`attemptsMade` atteint `3` avant que `status` ne passe à `failed`.

## Essayer

```bash
# Inscription : 202 immédiat, email traité en arrière-plan
curl -X POST http://localhost:5724/api/signups \
  -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","name":"Ada"}'

# Compteurs, jobs filtrés et détail d'un job
curl http://localhost:5724/api/queues/emails/counts
curl 'http://localhost:5724/api/queues/emails/jobs?status=completed'
curl 'http://localhost:5724/api/queues/emails/jobs?status=done'   # 400 QUEUE_STATUS_INVALID

# Reçu idempotent
curl -X POST http://localhost:5724/api/receipts \
  -H 'content-type: application/json' \
  -d '{"userId":"user_1","email":"ada@example.com","amount":42.5}'

# Job qui échoue, puis est retenté
curl -X POST http://localhost:5724/api/reports \
  -H 'content-type: application/json' \
  -d '{"userId":"user_42","fail":true}'
curl http://localhost:5724/api/reports
curl -X POST http://localhost:5724/api/queues/reports/jobs/<id>/retry
```

## Ce que montre l'exemple

| Fichier | Rôle |
| --- | --- |
| `source/jobs/job.types.ts` | Payloads `WelcomeEmailPayload`, `ReceiptEmailPayload`, `ReportPayload` et `SignupInput` |
| `source/jobs/signup.service.ts` | `SignupService` : `@InjectQueue("emails")`, `signup()` ajoute `send-welcome` avec un `jobId` stable et journalise `enqueued` |
| `source/jobs/email.service.ts` | `EmailService` : `send`, `record`, `sent`, `eventLog`, `clear` — transport factice plafonné à 100 entrées |
| `source/jobs/report.service.ts` | `ReportService` : `generate`, `recordFailure`, `list`, `failureLog`, `clear` — plafonné à 50 entrées |
| `source/processors/email.processor.ts` | `@Processor` / `@Process` / `@OnWorkerEvent` pour les templates `welcome` et `receipt` |
| `source/processors/report.processor.ts` | `build-report`, échec sur `fail` et enregistrement des échecs |
| `source/controllers/signups.controller.ts` | Producteur + validation d'entrée (`SIGNUP_INVALID`) |
| `source/controllers/receipts.controller.ts` | Producteur idempotent (`receipt:<userId>`) |
| `source/controllers/queues.controller.ts` | `QueuesController` (liste, santé, compteurs, jobs, filtre de statut, retry, suppression, drain, pause, resume) et `ReportsQueueController` |
| `source/main.ts` | Démarre l'`Application` ; les workers démarrent avec `QueueManager` |
| `tests/queues.test.ts` | 21 tests d'intégration sur le manager réel en backend mémoire |

`QueueManager.current` expose `service`, `counts`, `list`, `getJob`, `pause`,
`resume`, `drain`, `queueConfig`, `health`. Les processors et workers sont
découverts par le scanner (`*.processor.ts`) et arrêtés proprement au shutdown.

## Backend Redis / BullMQ

Ajoutez une connexion pour changer de backend :

```ts
bull: {
  enabled: true,
  connection: {urlEnv: "REDIS_URL"},
  queues: {emails: {concurrency: 5}, reports: {concurrency: 1}},
}
```

BullMQ n'est chargé paresseusement que lorsqu'une connexion est configurée. Le
backend mémoire reste le défaut en développement et en test.

## CLI

```bash
bun raiton queue list
bun raiton queue counts emails
bun raiton queue inspect emails --status failed
bun raiton queue retry emails <id> --yes
bun raiton queue drain emails --yes
bun raiton queue work
```

## Tests

```bash
bun run test
```

Les tests démarrent le `QueueManager` réel sur le backend mémoire, puis
vérifient :

- les métadonnées des processors (jobs, événements, file) et les options de job ;
- l'exécution par le worker (`attemptsMade`, `progress`, `returnValue`, ordre du
  journal d'événements) ;
- les retries puis l'état `failed` avec `attemptsMade` et `failedReason` ;
- la liste/configuration des files, la charge utile de santé, les clés de
  compteurs, le filtre de statut et `QUEUE_STATUS_INVALID` ;
- le détail d'un job (état `waiting`, payload, recherche dans une autre file →
  `404`) ;
- les producteurs signup et reçu, la forme exacte des réponses, la déduplication
  par `jobId`, des jobs distincts par utilisateur, et des validations qui
  n'enfilent rien ;
- le succès d'un rapport (`failures` vide) et son échec (`jobId` + raison) ;
- le retry (`200`, puis `409 JOB_NOT_RETRYABLE`, `404` pour un job inconnu), la
  double suppression, pause/resume/drain.

Le manager est arrêté à la fin du fichier : aucun timer ni worker ne fuit.

## Étapes suivantes

- [15-cqrs](../15-cqrs) — commandes et queries avec la même idée d'exécution
  asynchrone
- [10-scheduler](../10-scheduler) — travail différé ou récurrent avec des
  expressions cron
- [01-hello-world](../01-hello-world) — l'`Application` minimale
