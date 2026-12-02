# 09 — Events

Runtime événementiel : contrat versionné, validation, subscriber, événement
dérivé, idempotence et projection de lecture exposée en HTTP.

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
  └─ UsersService.register()
       ├─ UserProjection.register()            (état immédiat)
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

## Routes

| Méthode | Chemin | Description |
| --- | --- | --- |
| `POST` | `/api/users` | Valide le corps avec le contrat, crée l'utilisateur et publie l'événement |
| `GET` | `/api/users` | Liste la projection de lecture |
| `GET` | `/api/users/:id` | Détail d'un utilisateur et timeline des événements |

```bash
curl -X POST http://localhost:5719/api/users \
  -H 'content-type: application/json' \
  -d '{"email":"ada@example.com","name":"Ada Lovelace","plan":"free"}'

# La réponse contient l'utilisateur et le reçu de publication :
# {statusCode, data: {...}, event: {id, name, version, transport}}

curl http://localhost:5719/api/users
```

Après quelques millisecondes (traitement asynchrone du subscriber), le détail
montre `welcomeEmailQueued: true` et deux entrées de timeline. Le `POST` est
volontairement **sans attente du handler** : c'est la sémantique at-least-once
du runtime, pas une transaction distribuée.

## Ce que montre l'exemple

- `defineEvent()` : nom stable, version, schéma TypeBox, exemples et validation
  avant publication.
- Validation du corps HTTP avec `UserRegistered.validate()` : le contrat
  d'événement reste la source de vérité, sans dupliquer un DTO.
- `EventBus` injecté dans un service : le service ignore le transport.
- `@EventSubscriber()` et `@OnEvent()` découverts par le scanner
  (`*.event.ts`, `*.subscriber.ts`).
- Événement dérivé publié avec `ctx.publish()` : `correlationId` est conservé,
  `causationId` référence l'événement parent dans la timeline.
- `idempotency: true` : rejouer le même identifiant d'événement ne duplique pas
  les effets de bord.
- `dlq: true` : après épuisement des retries, l'enveloppe est conservée.
- Projection de lecture : l'état métier est reconstruit par les subscribers,
  pas écrit en dur dans le contrôleur.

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

Les tests utilisent `createEventHarness` (`raiton/events`) et ne contactent
aucun broker :

- validation du contrat et chemins d'erreur ;
- chaîne `UserRegistered → WelcomeEmailQueued` avec causalité ;
- idempotence sur un identifiant d'événement rejoué ;
- publication depuis HTTP, projection mise à jour après `drain()` ;
- corps invalide traduit en `400 VALIDATION_ERROR`.
