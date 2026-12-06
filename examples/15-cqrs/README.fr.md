# 15 — CQRS

[English](./README.md) | **Français**

Commandes, requêtes, handlers uniques, validation TypeBox, idempotence, machine
à états explicite, reçus asynchrones et contrôleurs HTTP fins. Le contrôleur ne
touche jamais le domaine : il passe uniquement par `CommandBus` et `QueryBus`.

- Framework : `raiton` `6.21.2-beta.46`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5725`, préfixe global `/api`

## Lancer

```bash
bun install            # depuis la racine du dépôt
bun run dev:cqrs       # depuis la racine du dépôt
# ou
cd examples/15-cqrs && bun run dev
```

Le serveur écoute sur **http://localhost:5725** avec le préfixe `/api`. En
développement, `GET /api/docs` sert la page OpenAPI.

## Contrats

`source/tickets/ticket.contracts.ts` déclare toute la surface avec TypeBox :

| Contrat | Type | Nom @ version | Payload | Résultat |
| --- | --- | --- | --- | --- |
| `CreateTicket` | commande | `tickets.create@1` | `{title: string(2..120), priority?: "low" \| "normal" \| "high"}` | `Ticket` |
| `AssignTicket` | commande | `tickets.assign@1` | `{id: uuid, assignee: string(2..80)}` | `Ticket` |
| `CloseTicket` | commande | `tickets.close@1` | `{id: uuid}` | `Ticket` |
| `ReopenTicket` | commande | `tickets.reopen@1` | `{id: uuid}` | `Ticket` |
| `GetTicket` | requête | `tickets.get@1` | `{id: uuid}` | `Ticket` |
| `ListTickets` | requête | `tickets.list@1` | `{status?: "open" \| "assigned" \| "closed"}` | `Ticket[]` |
| `GetTicketStats` | requête | `tickets.stats@1` | `{}` | `TicketStats` |

`Ticket` vaut `{id: uuid, title: string(2..120), priority, status, assignee?:
string(2), createdAt: ISO-8601}`. `TicketStats` vaut `{total, open, assigned,
closed, highPriority}`, tous des entiers positifs ou nuls.

Les schémas valident le payload **avant** l'exécution du handler. Une entrée
invalide produit `COMMAND_VALIDATION_ERROR` ou `QUERY_VALIDATION_ERROR` (`400`)
et le handler n'est jamais appelé.

## Handlers

| Handler | Contrat | Rôle |
| --- | --- | --- |
| `CreateTicketHandler` | `tickets.create` | Crée le ticket (`status: "open"`, priorité `normal` par défaut) |
| `AssignTicketHandler` | `tickets.assign` | Assigne le ticket, déclaré `{idempotent: true}` ; refuse un ticket fermé |
| `CloseTicketHandler` | `tickets.close` | Ferme le ticket, conserve l'assigné |
| `ReopenTicketHandler` | `tickets.reopen` | Réouvre un ticket fermé et retire l'assigné |
| `GetTicketHandler` | `tickets.get` | Lit un ticket |
| `ListTicketsHandler` | `tickets.list` | Liste les tickets, filtre de statut optionnel |
| `GetTicketStatsHandler` | `tickets.stats` | Agrégat en lecture seule, ne modifie jamais le dépôt |

Les fichiers `*.command-handler.ts` et `*.query-handler.ts` sont découverts par
le scanner. Chaque contrat a **exactement un** handler ; un doublon est refusé
avec `DUPLICATE_COMMAND_HANDLER` / `DUPLICATE_QUERY_HANDLER`.

## Machine à états

```text
création → open
open     --assign--> assigned
open     --close---> closed
assigned --close---> closed        (assigné conservé)
closed   --reopen--> open          (assigné retiré)
closed   --assign--> 409 TICKET_NOT_ASSIGNABLE
open     --reopen--> 409 TICKET_NOT_REOPENABLE
assigned --reopen--> 409 TICKET_NOT_REOPENABLE
```

`close` est idempotent sur la valeur du statut (fermer un ticket déjà fermé le
renvoie inchangé) mais `reopen` est gardé : seul un ticket `closed` peut
repasser à `open`, sinon la commande échoue avec `409` au lieu d'un no-op
silencieux. `assign` est gardé de la même façon pour qu'un ticket fermé ne
puisse pas revenir à `assigned`.

## Routes

| Méthode | Chemin | Bus | Succès |
| --- | --- | --- | --- |
| `POST` | `/api/tickets` | `CommandBus` → `tickets.create` | `201` `{statusCode: 201, data: Ticket}` |
| `GET` | `/api/tickets` | `QueryBus` → `tickets.list` | `200` `{tickets: Ticket[]}` |
| `GET` | `/api/tickets/stats` | `QueryBus` → `tickets.stats` | `200` `TicketStats` |
| `GET` | `/api/tickets/:id` | `QueryBus` → `tickets.get` | `200` `Ticket` |
| `POST` | `/api/tickets/:id/assign` | `CommandBus` → `tickets.assign` | `200` `Ticket` |
| `POST` | `/api/tickets/:id/close` | `CommandBus` → `tickets.close` | `200` `Ticket` |
| `POST` | `/api/tickets/:id/reopen` | `CommandBus` → `tickets.reopen` | `200` `Ticket` |
| `POST` | `/api/ticket-jobs` | `executeCqrsAsync(CommandBus, …)` | `202` `{statusCode: 202, data: reçu}` |
| `GET` | `/api/ticket-jobs/:id` | `getCqrsAsyncResult(id)` | `200` reçu (`queued`/`running`/`completed`/`failed`) |

`GET /api/tickets/stats` est déclaré avant `GET /api/tickets/:id` : le segment
statique gagne sur le paramètre, la route de statistiques n'est donc jamais lue
comme un identifiant de ticket.

## Contrat HTTP

| Requête | Statut | Corps | Remarques |
| --- | ---: | --- | --- |
| `POST /api/tickets` avec `{title, priority?}` | `201` | `{statusCode: 201, data: Ticket}` | `priority` vaut `normal` par défaut ; `status` démarre à `open` |
| `POST /api/tickets` avec `{title: "x"}` | `400` | `{errorCode: "COMMAND_VALIDATION_ERROR", message: 'Invalid command payload for "tickets.create"', …}` | Titre plus court que 2 caractères |
| `POST /api/tickets` avec un titre de 121 caractères, une priorité inconnue ou un corps vide | `400` | `COMMAND_VALIDATION_ERROR` | Le handler ne s'exécute pas, rien n'est stocké |
| `POST /api/tickets` deux fois avec la même `idempotencyKey` | `409` | `{errorCode: "CQRS_IDEMPOTENCY_CONFLICT", message: "This operation was already processed", …}` | Le store marque la clé comme traitée ; le résultat d'origine n'est **pas** rejoué |
| `GET /api/tickets` | `200` | `{"tickets":[…]}` | Triés par `createdAt` croissant |
| `GET /api/tickets?status=assigned` | `200` | `{"tickets":[…]}` | Filtre de statut exact |
| `GET /api/tickets?status=done` | `400` | `{errorCode: "QUERY_VALIDATION_ERROR", message: 'Invalid query payload for "tickets.list"', …}` | Statut inconnu |
| `GET /api/tickets/stats` | `200` | `{total, open, assigned, closed, highPriority}` | `highPriority` compte tous les tickets, quel que soit leur statut |
| `GET /api/tickets/:id` | `200` | `Ticket` | UUID inconnu → `404` |
| `GET /api/tickets/not-a-uuid` | `400` | `{errorCode: "QUERY_VALIDATION_ERROR", message: 'Invalid query payload for "tickets.get"', …}` | `id` doit être un UUID |
| `GET /api/tickets/:uuid-inconnu` | `404` | `{errorCode: "TICKET_NOT_FOUND", message: "Ticket introuvable : <id>", …}` | Levée par le handler, traduite par le contrôleur |
| `POST /api/tickets/:id/assign` avec `{assignee}` | `200` | `Ticket` avec `status: "assigned"` | `assignee` doit faire 2 à 80 caractères |
| `POST /api/tickets/:id/assign` avec `{assignee: ""}` | `400` | `{errorCode: "COMMAND_VALIDATION_ERROR", message: 'Invalid command payload for "tickets.assign"', …}` | Validé avant le handler |
| `POST /api/tickets/:id/assign` sur un ticket fermé | `409` | `{errorCode: "TICKET_NOT_ASSIGNABLE", message: "Le ticket <id> est fermé", …}` | Le ticket reste `closed` et sans assigné |
| `POST /api/tickets/:id/close` | `200` | `Ticket` avec `status: "closed"` | L'assigné est conservé |
| `POST /api/tickets/:id/reopen` sur un ticket fermé | `200` | `Ticket` avec `status: "open"` et sans clé `assignee` | L'assigné est retiré |
| `POST /api/tickets/:id/reopen` sur un ticket ouvert/assigné | `409` | `{errorCode: "TICKET_NOT_REOPENABLE", message: "Le ticket <id> n'est pas fermé (<status>)", …}` | Transition gardée |
| Toute commande sur un UUID inconnu (`assign`, `close`, `reopen`) | `404` | `{errorCode: "TICKET_NOT_FOUND", message: "Ticket introuvable : <id>", …}` | Même erreur pour les trois commandes |
| `POST /api/ticket-jobs` avec un corps valide | `202` | `{statusCode: 202, data: {id, kind: "command", name, version, status, transport: "inline", …}}` | Reçu renvoyé avant la fin du handler |
| `POST /api/ticket-jobs` avec `{title: "x"}` | `202` | reçu avec `status: "failed"` et `errorCode: "COMMAND_VALIDATION_ERROR"` | Transport inline : l'échec est déjà dans le reçu |
| `GET /api/ticket-jobs/:id` (reçu connu) | `200` | reçu (`completed` avec `result`, ou `failed` avec `error`) | `completedAt` est renseigné à l'état terminal |
| `GET /api/ticket-jobs/:id-inconnu` | `404` | `{errorCode: "CQRS_RECEIPT_NOT_FOUND", message: "Reçu introuvable", …}` | N'importe quelle chaîne est acceptée comme id |

Toute erreur utilise l'enveloppe du framework ; les codes CQRS sont traduits par
`translate()` dans `tickets.controller.ts` :

```json
{
  "error": true,
  "schemaVersion": "1.0.0",
  "code": "TICKET_NOT_FOUND",
  "statusCode": 404,
  "message": "Ticket introuvable : 6f1…",
  "errorCode": "TICKET_NOT_FOUND",
  "docsUrl": "https://protorians.github.io/raiton.docs/en/docs/6.x/cqrs/",
  "requestId": "…"
}
```

## Essayer

```bash
curl -i -X POST http://localhost:5725/api/tickets \
  -H 'content-type: application/json' \
  -d '{"title":"Écran cassé","priority":"high"}'
# HTTP/1.1 201 Created
# {"statusCode":201,"data":{"id":"…","title":"Écran cassé","priority":"high","status":"open","createdAt":"2026-…"}}

ID="…"   # id renvoyé ci-dessus

curl -X POST http://localhost:5725/api/tickets/$ID/assign \
  -H 'content-type: application/json' \
  -d '{"assignee":"Ada"}'
# {"id":"…","status":"assigned","assignee":"Ada",…}

curl 'http://localhost:5725/api/tickets?status=assigned'
# {"tickets":[{"id":"…","status":"assigned",…}]}

curl http://localhost:5725/api/tickets/stats
# {"total":1,"open":0,"assigned":1,"closed":0,"highPriority":1}

curl -X POST http://localhost:5725/api/tickets/$ID/close
# {"id":"…","status":"closed","assignee":"Ada",…}

curl -X POST http://localhost:5725/api/tickets/$ID/reopen
# {"id":"…","status":"open",…}          # pas de clé assignee

curl -i -X POST http://localhost:5725/api/tickets/$ID/reopen
# HTTP/1.1 409 Conflict
# {"errorCode":"TICKET_NOT_REOPENABLE",…,"message":"Le ticket … n'est pas fermé (open)"}

# Idempotence : le second appel avec la même clé est refusé
curl -X POST http://localhost:5725/api/tickets \
  -H 'content-type: application/json' \
  -d '{"title":"Paiement","idempotencyKey":"pay-42"}'
curl -i -X POST http://localhost:5725/api/tickets \
  -H 'content-type: application/json' \
  -d '{"title":"Paiement","idempotencyKey":"pay-42"}'
# HTTP/1.1 409 Conflict
# {"errorCode":"CQRS_IDEMPOTENCY_CONFLICT",…}

# Exécution asynchrone : reçu immédiat, résultat consultable ensuite
curl -X POST http://localhost:5725/api/ticket-jobs \
  -H 'content-type: application/json' \
  -d '{"title":"Job ticket"}'
# {"statusCode":202,"data":{"id":"…","status":"queued",…}}

curl http://localhost:5725/api/ticket-jobs/<receipt-id>
# {"id":"…","status":"completed","result":{…}}
```

## Pipeline et idempotence

`Application` installe les middlewares CQRS par défaut quand `cqrs.enabled` est
vrai : logging, métriques et autorisation des handlers (`roles` / `scopes`).

`source/tickets/cqrs.setup.ts` ajoute l'idempotence applicative :

```ts
CommandBus.current.pipeline.use(
  idempotencyMiddleware(new MemoryIdempotencyStore(), 60_000),
)
```

La clé provient du corps de la requête (`idempotencyKey`) et est transmise au
bus comme métadonnée. Un rejeu est refusé avec `CQRS_IDEMPOTENCY_CONFLICT` au
lieu de réexécuter l'effet de bord. `MemoryIdempotencyStore` marque la clé comme
traitée ; il ne renvoie pas le résultat précédent, donc le second appel reçoit un
`409`, pas le premier ticket. En production, remplacez le store mémoire par
Redis/SQL.

`configureCqrsExample()` est idempotent : le middleware n'est installé qu'une
fois par processus.

## Asynchrone

`executeCqrsAsync(bus, message)` renvoie un reçu (`queued`) et exécute le handler
au microtask suivant. `getCqrsAsyncResult(id)` expose l'état final (`completed`
avec `result`, ou `failed` avec `error`). La surface HTTP est :

- `POST /ticket-jobs` → `202` sans attendre le handler ;
- `GET /ticket-jobs/:id` → le reçu, à n'importe quel stade.

Avec le transport `inline`, un payload invalide produit un `202` dont le reçu est
déjà `failed` avec `errorCode: "COMMAND_VALIDATION_ERROR"` : l'erreur de
validation n'est pas transformée en `4xx` puisque le travail a été accepté.

## Configuration

```ts
cqrs: {
  enabled: true,
  maxDepth: 8,
  timeoutMs: 5_000,
  idempotency: {enabled: true, ttlMs: 60_000},
  events: {enabled: false, outbox: false},
  async: {enabled: true, transport: "inline"},
}
```

En production, branchez un store d'idempotence durable et un vrai transport
asynchrone (scheduler ou Bull) au lieu du transport inline.

## Ce que montre l'exemple

- `source/main.ts` — bootstrap, `configureCqrsExample()` et le plugin OpenAPI
  (hors production). Aucun handler n'est monté à la main : le scanner s'en
  charge.
- `source/controllers/tickets.controller.ts` — surface HTTP synchrone et le
  helper `translate()` qui traduit `CqrsError` en `HttpException` (statut et code
  stable). `POST /tickets` transmet `idempotencyKey` quand elle est présente.
- `source/controllers/ticket-jobs.controller.ts` — variante asynchrone :
  `executeCqrsAsync` plus `getCqrsAsyncResult`, `404 CQRS_RECEIPT_NOT_FOUND` pour
  un reçu inconnu.
- `source/tickets/ticket.contracts.ts` — schémas TypeBox, types inférés et
  déclarations `defineCommand` / `defineQuery` avec `version: 1` explicite.
- `source/tickets/commands.command-handler.ts` — quatre handlers de commande, le
  helper `requireTicket` et les deux transitions gardées
  (`TICKET_NOT_ASSIGNABLE`, `TICKET_NOT_REOPENABLE`).
- `source/tickets/queries.query-handler.ts` — trois handlers de requête ; le
  handler de statistiques ne modifie jamais le dépôt.
- `source/tickets/ticket.repository.ts` — `Map` en singleton partagée par tous
  les handlers. `reopen` reconstruit le ticket sans son `assignee`.
- `source/tickets/cqrs.setup.ts` — middleware d'idempotence opt-in avec store
  mémoire, installé une seule fois.
- `tests/cqrs.test.ts` — 14 tests d'intégration utilisant `createCqrsHarness` et
  les bus réels.

## Tests

```bash
bun run test
```

La suite couvre le registre, les bus et la surface HTTP :

- **Registre** — handlers de commande et de requête enregistrés une fois,
  versions `[1]` pour `tickets.create`, `tickets.reopen` et `tickets.stats`.
- **Aller-retour par les bus** — création, assignation, lecture, liste filtrée,
  fermeture.
- **Validation avant le handler** — un titre trop court est refusé et rien n'est
  stocké.
- **Idempotence au niveau handler** — même clé + même payload → conflit, un seul
  ticket.
- **Reçu asynchrone** — `queued`/`running` puis `completed` avec le résultat.
- **Chemin HTTP nominal** — `201`, assignation, liste filtrée, lecture,
  fermeture, `404`, job asynchrone `202` → `completed`.
- **Machine à états** — la fermeture conserve l'assigné, la réouverture le
  retire et refuse un ticket ouvert avec `409`, puis l'assignation remarche.
- **Ticket fermé** — `assign` répond `409 TICKET_NOT_ASSIGNABLE` et le ticket
  reste fermé.
- **Statistiques** — agrégat exact, la route statique gagne sur `/:id`, lecture
  seule.
- **Idempotence HTTP** — rejeu en `409`, un seul ticket ; une nouvelle clé crée
  un second ticket.
- **Bornes du schéma** — titres de 1 et 121 caractères, priorité inconnue, corps
  vide, puis exactement 2 et 120 caractères acceptés.
- **Validation query/URL** — statut inconnu, id non UUID, assigné vide, chacun
  avec son code et son message exacts.
- **Ticket absent** — `assign`, `close` et `reopen` répondent tous `404`.
- **Job en échec** — payload invalide → reçu `failed` en `202`, puis `GET`
  renvoie l'échec ; reçu inconnu → `404 CQRS_RECEIPT_NOT_FOUND`.

Le harness repart d'un registre propre à chaque test ; aucun broker ni port n'est
nécessaire.

## CLI

```bash
bun raiton cqrs list
bun raiton cqrs graph
bun raiton cqrs check
```

## Dépannage

| Symptôme | Cause probable |
| --- | --- |
| `COMMAND_VALIDATION_ERROR` à la création | Titre hors `2..120`, priorité inconnue ou corps vide |
| `QUERY_VALIDATION_ERROR` sur `/tickets/:id` | L'id n'est pas un UUID (par exemple `stats` mal orthographié) |
| `409 CQRS_IDEMPOTENCY_CONFLICT` | La même `idempotencyKey` a déjà été traitée dans les 60 s |
| `409 TICKET_NOT_ASSIGNABLE` | Assignation tentée sur un ticket fermé : réouvrez-le d'abord |
| `409 TICKET_NOT_REOPENABLE` | Réouverture tentée sur un ticket ouvert ou assigné |
| Job asynchrone bloqué en `queued` | Le transport inline s'exécute sur un microtask ; en test, attendez `completed` |

## Étapes suivantes

- [`16-ai`](../16-ai) — une passerelle pilotée par des handlers CQRS et un
  provider IA.
- [`14-queues`](../14-queues) — traitement d'arrière-plan durable au lieu du
  transport inline.
