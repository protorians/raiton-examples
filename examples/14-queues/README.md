# 14 — Queues

Files de jobs avec processors décorés, workers, retries, événements et routes
d'exploitation. Le backend par défaut est **mémoire** : aucun Redis n'est requis.

## Lancer l'exemple

```bash
bun run dev:queues
```

Serveur : **http://localhost:5724**, préfixe `/api`.

`raiton.config.ts` active `bull` sans `connection` : le manager sélectionne le
backend mémoire, qui implémente le même contrat que l'adaptateur BullMQ.

## Processors

| Processor | File | Jobs |
| --- | --- | --- |
| `EmailProcessor` | `emails` | `send-welcome`, `send-receipt` |
| `ReportProcessor` | `reports` | `build-report` |

`EmailProcessor` déclare `@Processor("emails", {concurrency: 2})`,
`@Process("send-welcome")`, `@Process("send-receipt")` et deux handlers
`@OnWorkerEvent("completed" | "failed")`.

`ReportProcessor` échoue volontairement quand le payload contient
`fail: true`, ce qui permet d'observer les retries puis l'état `failed`.

> **Contournement bêta** : dans `raiton@6.19.0-beta.39`, les décorateurs de
> méthode s'exécutent avant le décorateur de classe alors que ce dernier crée
> les métadonnées. Un bloc `static` initialise donc les métadonnées sur le
> constructeur et le prototype avant `@Process`. Retirez-le quand le framework
> corrige l'ordre d'initialisation.

## Producteur et routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `POST` | `/api/signups` | Crée un utilisateur et met `send-welcome` en file (`202`) |
| `POST` | `/api/reports` | Met `build-report` en file, avec `fail` optionnel (`202`) |
| `GET` | `/api/reports` | Rapports générés et journal des échecs |
| `GET` | `/api/queues` | Files connues et configuration |
| `GET` | `/api/queues/:name/counts` | Compteurs waiting/active/completed/failed… |
| `GET` | `/api/queues/:name/jobs` | Jobs, filtre `?status=completed` |
| `GET` | `/api/queues/:name/jobs/:id` | Détail d'un job |
| `POST` | `/api/queues/:name/pause` | Suspend la consommation |
| `POST` | `/api/queues/:name/resume` | Reprend la consommation |
| `POST` | `/api/queues/:name/drain` | Vide les jobs non actifs |

```bash
# Inscription : réponse immédiate, email traité en arrière-plan
curl -X POST http://localhost:5724/api/signups \
  -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","name":"Ada"}'

# Observer les compteurs et le job
curl http://localhost:5724/api/queues/emails/counts
curl 'http://localhost:5724/api/queues/emails/jobs?status=completed'

# Job qui échoue puis est retenté
curl -X POST http://localhost:5724/api/reports \
  -H 'content-type: application/json' \
  -d '{"userId":"user_42","fail":true}'

curl http://localhost:5724/api/reports
```

## Ce que montre l'exemple

- `@Processor(queue, {concurrency})`, `@Process(name)`, `@OnWorkerEvent(event)`.
- `@InjectQueue("emails")` : un `QueueService` typé est injecté dans
  `SignupService` comme n'importe quelle dépendance.
- `queue.add(name, data, {jobId, attempts, backoff, metadata})` : identifiant
  stable, retries et backoff.
- Le service HTTP répond `202` sans attendre le worker ; le job est traité en
  arrière-plan.
- `QueueManager` : `service`, `counts`, `list`, `getJob`, `pause`, `resume`,
  `drain`, `stop`.
- Les événements `completed` / `failed` alimentent un journal métier.
- Les processors et workers sont découverts par le scanner
  (`*.processor.ts`) et arrêtés proprement au shutdown.

## Backend Redis / BullMQ

Pour utiliser BullMQ, ajoutez une connexion :

```ts
bull: {
  enabled: true,
  connection: {urlEnv: "REDIS_URL"},
  queues: {emails: {concurrency: 5}, reports: {concurrency: 1}},
}
```

Le paquet BullMQ est chargé paresseusement uniquement lorsqu'une connexion est
configurée. Le backend mémoire reste le défaut en développement et en test.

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

- métadonnées des processors et de leurs jobs ;
- exécution d'un job par le worker et événement `completed` ;
- retries puis passage en `failed` avec `attemptsMade` et raison ;
- production depuis HTTP, compteurs, liste et détail de job ;
- pause / reprise / drain d'une file via HTTP ;
- `404 QUEUE_NOT_FOUND` pour une file inconnue.

Le manager est arrêté à la fin du fichier ; les timers et workers ne fuient pas.
