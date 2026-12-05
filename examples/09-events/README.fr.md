# 09 — Events

[English](./README.md) | **Français**

Runtime événementiel : contrat versionné, validation, subscriber, événement
dérivé, idempotence et projection de lecture exposée en HTTP.

- Framework : `raiton` `6.20.1-beta.42`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5719`, préfixe global `/api`

## Lancer l'exemple

```bash
bun run dev:events
```

Serveur : **http://localhost:5719**, préfixe `/api`.

Le transport par défaut est **mémoire** : aucun broker n'est nécessaire. Les
événements sont livrés dans le processus, ce qui suffit pour le développement,
les tests et un monolithe modulaire.

## Chaîne d'événements

```text
POST /api/users
  └─ UsersController.create()             (validation du contrat, unicité email)
       └─ UsersService.register()
            ├─ UserProjection.register()  (état immédiat)
            └─ EventBus.publish(UserRegistered)
                 └─ UserEventsSubscriber.registered()
                      ├─ ajoute une entrée de timeline
                      └─ ctx.publish(WelcomeEmailQueued)
                           └─ UserEventsSubscriber.queued()
                                ├─ marque welcomeEmailQueued
                                └─ ajoute une entrée de timeline
```

Les deux contrats vivent dans `source/events/user-registered.event.ts` :

- `examples.user.registered@1` — payload `{userId, email, name, plan}` ;
- `examples.user.welcome-email-queued@1` — événement dérivé `{userId, email}`.

Le subscriber `source/subscribers/user-events.subscriber.ts` déclare
`@EventSubscriber({idempotency: true, dlq: true})` et deux méthodes `@OnEvent`.
Il injecte la projection via `@Inject(UserProjection)`.

## Contrat HTTP

| Méthode | Chemin | Succès | Erreurs |
| --- | --- | --- | --- |
| `POST` | `/api/users` | `201` `{statusCode, data: user, event: {id, name, version, transport}}` | `400 VALIDATION_ERROR` (issues du contrat), `409 EMAIL_ALREADY_REGISTERED` |
| `GET` | `/api/users` | `200` `{users: [...]}`, triés par date d'inscription | — |
| `GET` | `/api/users/:id` | `200` utilisateur (`welcomeEmailQueued`, `timeline`) | `404 USER_NOT_FOUND` |
| `GET` | `/api/users/:id/timeline` | `200` `{userId, timeline: [{event, eventId, correlationId, causationId, at}]}` | `404 USER_NOT_FOUND` |
| `POST` | `/api/users/:id/welcome-email` | `202` `{data: {userId, event: {id, name, version, transport}}}` | `404 USER_NOT_FOUND` |
| `GET` | `/api/events/contracts` | `200` `{contracts: [{name, version, key, description, payload, examples}]}` | — |
| `GET` | `/api/events/contracts/:name` | `200` description d'un contrat | `404 EVENT_CONTRACT_NOT_FOUND` |

### Règles du contrat

| Champ | Règle | Échec |
| --- | --- | --- |
| `userId` | requis, `minLength: 1` | `400`, chemin d'issue `userId` |
| `email` | requis, `format: "email"` | `400`, chemin d'issue `email` |
| `name` | requis, `2..80` caractères, borne haute inclusive | `400`, chemin d'issue `name`, message `Expected string length less or equal to 80` |
| `plan` | `"free" \| "pro"` (défaut `free`) | `400`, chemin d'issue `plan`, message `Expected union value` |

La validation est faite par `UserRegistered.validate()`, sans DTO dupliqué. Un
corps refusé produit `400 VALIDATION_ERROR` avec les issues concaténées dans le
message (`Payload invalide (email: …; name: …)`) et ne crée rien : ni ligne de
projection, ni événement.

### Cas limites

| Situation | Réponse observée |
| --- | --- |
| Même email deux fois, quelle que soit la casse (`Ada@Example.com`) | `409 EMAIL_ALREADY_REGISTERED` ; le contrôle précède `register`, donc aucun événement n'est publié et le premier utilisateur reste intact |
| Identifiant d'événement rejoué (`{id: "fixed"}` deux fois) | La clé d'idempotence du subscriber ignore la seconde livraison : une seule paire de timeline, `handled` longueur `1` |
| Rejeu de l'email de bienvenue (`POST …/welcome-email` deux fois) | Même identifiant déterministe `welcome:<userId>` : `202` les deux fois, une seule entrée de timeline ajoutée |
| Événement dérivé | `correlationId` conservé depuis le parent, `causationId` égal à l'`eventId` du parent |
| Enveloppe d'identité étrangère | `parse()` la refuse avec `EVENT_ENVELOPE_INVALID` : `Envelope identity x@1 does not match examples.user.registered@1` |
| Subscriber qui échoue toujours | Après `attempts + 1` essais l'enveloppe part en DLQ (`attempts: 3` pour 2 retries), `handled` reste vide |
| Nom de contrat inconnu | `404 EVENT_CONTRACT_NOT_FOUND` (`Contrat inconnu : …`) |
| Utilisateur inconnu | `404 USER_NOT_FOUND` en lecture, timeline et rejeu |

## Catalogue de contrats

`GET /api/events/contracts` est généré par `defineEvent()` : clé stable
`name@version`, description, JSON Schema dérivé du schéma de payload et exemples
déclarés. Aucun import TypeScript n'est nécessaire côté client.

```json
{
  "name": "examples.user.registered",
  "version": 1,
  "key": "examples.user.registered@1",
  "description": "Un utilisateur vient de s'inscrire sur la plateforme",
  "payload": {
    "type": "object",
    "required": ["userId", "email", "name", "plan"],
    "properties": {
      "userId": {"minLength": 1, "type": "string"},
      "email": {"format": "email", "type": "string"},
      "name": {"minLength": 2, "maxLength": 80, "type": "string"},
      "plan": {"anyOf": [{"const": "free", "type": "string"}, {"const": "pro", "type": "string"}]}
    }
  },
  "examples": [{"name": "default", "payload": {"userId": "user_1", "email": "ada@example.com", "name": "Ada Lovelace", "plan": "free"}}]
}
```

## Essayer

```bash
BASE=http://localhost:5719/api

curl -s -X POST $BASE/users \
  -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","name":"Ada Lovelace","plan":"free"}'
# → {"statusCode":201,"data":{...},"event":{"id":"evt_…","name":"examples.user.registered","version":1,"transport":"memory"}}

# Email en doublon (insensible à la casse) → 409 EMAIL_ALREADY_REGISTERED
curl -s -X POST $BASE/users \
  -H 'content-type: application/json' \
  -d '{"email":"Ada@Example.com","name":"Ada Again","plan":"pro"}'

# Contrat invalide → 400 VALIDATION_ERROR avec la liste des issues
curl -s -X POST $BASE/users \
  -H 'content-type: application/json' \
  -d '{"email":"pas-un-email","name":"A"}'

# Projection après le passage du subscriber
curl -s $BASE/users
curl -s $BASE/users/<id>
curl -s $BASE/users/<id>/timeline

# Rejeu idempotent de l'événement dérivé
curl -s -X POST $BASE/users/<id>/welcome-email
curl -s -X POST $BASE/users/<id>/welcome-email

# Catalogue des contrats
curl -s $BASE/events/contracts
curl -s $BASE/events/contracts/examples.user.registered
```

Après quelques millisecondes (traitement asynchrone du subscriber), le détail
montre `welcomeEmailQueued: true` et deux entrées de timeline. Le `POST` est
volontairement **sans attente du handler** : c'est la sémantique at-least-once
du runtime, pas une transaction distribuée.

## Ce que montre l'exemple

| Fichier | Rôle |
| --- | --- |
| `source/events/user-registered.event.ts` | `UserRegistered` (nom, version, payload TypeBox, metadata, exemple) et l'événement dérivé `WelcomeEmailQueued` |
| `source/subscribers/user-events.subscriber.ts` | `@EventSubscriber` avec `queue`, `concurrency`, `retry`, `dlq`, `idempotency` ; handlers `@OnEvent` et `ctx.publish` |
| `source/users/users.service.ts` | Publie sur `EventBus` avec en-têtes ; identifiant déterministe `welcome:<userId>` pour le rejeu |
| `source/users/user.projection.ts` | Read model : `register`, `find`, `findByEmail` (insensible à la casse), `all`, `appendTimeline`, `markWelcomeEmailQueued`, `clear` |
| `source/users/user.types.ts` | `RegisterUserBody`, `UserView`, `TimelineEntry` |
| `source/controllers/users.controller.ts` | Validation du contrat, garde d'unicité `409`, routes timeline et rejeu |
| `source/controllers/events.controller.ts` | Catalogue de contrats construit depuis `jsonSchema()` et `examples` |
| `tests/events.test.ts` | 12 tests via le harness mémoire et `Application.handle` |

Points clés :

- `defineEvent()` : nom stable, version, schéma TypeBox, exemples et validation
  avant publication.
- Validation du corps HTTP avec `UserRegistered.validate()` : le contrat
  d'événement reste la source de vérité unique.
- `EventBus` injecté dans un service : le service ignore le transport.
- `@EventSubscriber()` et `@OnEvent()` découverts par le scanner
  (`*.event.ts`, `*.subscriber.ts`).
- Événement dérivé publié avec `ctx.publish()` : `correlationId` est conservé et
  `causationId` référence l'événement parent.
- `idempotency: true` : rejouer le même identifiant d'événement ne duplique pas
  les effets de bord.
- `dlq: true` : après épuisement des retries, l'enveloppe est conservée avec la
  dernière erreur pour investigation.

## Configuration

`raiton.config.ts` active le runtime et fixe la politique de fiabilité :

```ts
events: {
  enabled: true,
  defaultTransport: "memory",
  retry: {attempts: 3, backoff: "exponential", baseDelayMs: 200, maxDelayMs: 2_000, jitter: true},
  dlq: {enabled: true},
  idempotency: {enabled: true, ttlMs: 86_400_000},
}
```

Variables d'environnement utiles : `RAITON_EVENTS_ENABLED`,
`RAITON_EVENTS_TRANSPORT`, `RAITON_EVENTS_DLQ`, `RAITON_REDIS_URL`,
`RAITON_AMQP_URL`. Le transport mémoire n'est **pas durable** : en production,
utilisez Redis Streams ou RabbitMQ (voir `docs/user-guide/events/transports.md`
du framework).

## CLI

```bash
bun raiton events list
bun raiton events inspect examples.user.registered
bun raiton events graph
bun raiton events publish examples.user.registered \
  --payload '{"userId":"u1","email":"a@b.com","name":"Ada Lovelace","plan":"free"}' \
  --dry-run
bun raiton events dlq list
```

## Tests

```bash
bun run test
```

Les tests utilisent `createEventHarness` (`raiton/events`) et ne contactent aucun
broker :

| Test | Ce qu'il fige |
| --- | --- |
| Validation du contrat | un payload valide passe ; les issues `email` et `name` sont remontées |
| Chaîne et causalité | deux entrées de timeline dans l'ordre, `correlationId` conservé, `causationId` = `eventId` du parent, DLQ vide |
| Idempotence | même identifiant deux fois : une seule livraison `handled`, pas de doublon d'effet |
| Publication HTTP | `201`, enveloppe d'événement, projection à jour après `drain()` |
| Timeline et rejeu | `202` avec `welcome:<id>`, timeline incrémentée une seule fois, `404` pour un utilisateur inconnu |
| Corps invalide | `400 VALIDATION_ERROR` et projection vide |
| Email en doublon | `409 EMAIL_ALREADY_REGISTERED`, insensible à la casse, aucun second événement reçu |
| Catalogue de contrats | payload exact des deux contrats, schéma, exemples, `key` |
| Contrat inconnu | `404 EVENT_CONTRACT_NOT_FOUND` |
| Bornes du contrat | `name` 80 accepté / 81 refusé, union `plan`, issues `userId` manquant |
| `create` / `parse` | id `evt_`, en-têtes réservés, identité étrangère refusée |
| DLQ | `attempts: 3`, enveloppe d'origine et corrélation conservées, message d'erreur, `handled` vide |

## Étapes suivantes

- [`10-scheduler`](../10-scheduler) : cron, intervalles et tâches nommées.
- [`11-plugins`](../11-plugins) : scopes de plugins, hooks et middlewares.
- [`08-websockets`](../08-websockets) : état par connexion et trames temps réel.
