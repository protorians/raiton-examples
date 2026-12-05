# 08 — WebSockets

[English](./README.md) | **Français**

Temps réel avec les décorateurs socket de Raiton : namespaces, handlers de
connexion/déconnexion, messages bruts, événements nommés et état par connexion.

- Framework : `raiton` `6.20.1-beta.42`
- Runtime : **Bun** (`>= 1.4`)
- Port : `5718`, préfixe global `/api`

## Lancer l'exemple

```bash
bun run dev:websockets
```

Serveur : **http://localhost:5718**, préfixe `/api`.

- HTTP : `http://localhost:5718/api/chat/stats`
- WebSocket : `ws://localhost:5718/api/chat`
- WebSocket : `ws://localhost:5718/api/notifications`

Le préfixe applicatif est optionnel côté socket : `ws://localhost:5718/chat`
atteint le même namespace que `/api/chat` (le runtime retire le préfixe avant
de chercher le socket).

## Ce que montre l'exemple

| Artifact | Rôle |
| --- | --- |
| `source/sockets/chat.socket.ts` | Namespace `/chat` : `ping`, `join`, `message`, `retract`, `history`, `leave` |
| `source/sockets/notifications.socket.ts` | Namespace `/notifications` : `status`, `subscribe`, `unsubscribe`, `reset` |
| `source/chat/chat.service.ts` | Singleton partagé par tous les sockets et les routes HTTP ; exporte `MAX_MESSAGE_LENGTH` (500) |
| `source/chat/chat.types.ts` | Charges utiles des trames : `JoinRoomInput`, `SendMessageInput`, `RetractMessageInput`, `RoomInput`, `ChatMessage` |
| `source/controllers/chat.controller.ts` | Snapshot HTTP de l'état temps réel |
| `source/main.ts` | Démarre l'`Application` ; les sockets sont découverts par le scanner d'artifacts |

Points clés :

- `@Socket("/chat")` déclare le namespace et enregistre la classe dans le
  conteneur d'injection en **transient** : une instance par connexion.
- `@OnSocketConnect()` / `@OnSocketDisconnect()` suivent le cycle de vie de la
  connexion. L'exemple met à jour un compteur dans le singleton.
- `@OnSocketMessage("ping")` reçoit les trames `message` (y compris les trames
  sans champ `event`).
- `@OnSocketEvent("join")` cible un événement nommé.
- La liste des salons rejoints vit sur l'instance transiente : deux clients ont
  des listes indépendantes.
- L'historique vit dans `ChatService` (singleton) : les messages sont visibles
  par les autres sockets et par les routes HTTP.
- Chaque handler retourne `RaitonResponses(...)` ; le runtime sérialise la
  valeur retournée en trame JSON pour le client émetteur.

> Le runtime socket livré dans cette version répond à l'émetteur. Pour diffuser
> un message à tous les clients, combinez les sockets avec le bus d'événements
> (voir `09-events`) ou un adaptateur temps réel dédié. L'exemple évite donc de
> promettre un broadcast qu'il ne ferait pas.

## Protocole

Le client envoie une trame JSON `{ event, data }` :

```json
{"event": "join", "data": {"room": "general", "author": "Ada"}}
```

| Cas | Réponse |
| --- | --- |
| Événement trouvé | La valeur retournée par le handler |
| Événement inconnu | `{statusCode: 404, message: "Socket event \"x\" not found", data: null}` |
| Erreur non gérée | `{statusCode: 500, message: "Internal server error", data: null}` |
| Trame sans `event` | Routée vers le premier handler de type `message` |

Une réponse typique de `ping` :

```json
{
  "statusCode": 200,
  "message": "pong",
  "data": {
    "echo": "bonjour",
    "connectedAt": "2026-12-02T10:00:00.000Z",
    "rooms": [],
    "stats": {"connections": 1, "rooms": 0, "messages": 0}
  }
}
```

### Contrat de `/chat`

Chaque handler nettoie ses entrées texte (`room`, `author`, `text`, `id`) avant
usage : `"  general  "` et `"general"` désignent donc le même salon.

| Événement | Charge utile | Succès | Erreurs, dans l'ordre d'évaluation |
| --- | --- | --- | --- |
| `ping` | `{echo?: string}` ou une trame brute | `200` `{echo, connectedAt, rooms, stats}` | — |
| `join` | `{room, author}` | `200` `{room, author, rooms, history}` | `400 room is required`, `400 author is required` |
| `message` | `{room, author, text}` | `201` `{message, historySize}` | `400 room, author and text are required` · `400 text is too long (max 500 characters)` · `403 Join <room> before writing` |
| `retract` | `{room, id, author}` | `200` `{room, id, historySize}` | `400 room, id and author are required` · `403 Join <room> before retracting` · `404 Message <id> not found` · `403 Only the author can retract this message` |
| `history` | `{room}` | `200` `{room, messages}` | `400 room is required` · `403 Join <room> before reading` |
| `leave` | `{room}` | `200` `{room, rooms}` | `400 room is required` ; un salon inconnu est un no-op |

### Contrat de `/notifications`

| Événement | Charge utile | Succès | Erreurs |
| --- | --- | --- | --- |
| `status` | — | `200` `{connectedAt, topics}` (triés) | — |
| `subscribe` | `{topic}` | `200` `{topics}`, doublons ignorés | `400 topic is required` |
| `unsubscribe` | `{topic}` | `200` `{topics}`, sujet inconnu ignoré | `400 topic is required` |
| `reset` | — | `200` `{topics: []}`, idempotent | — |

### Limites et cas limites

| Règle | Comportement |
| --- | --- |
| Texte du message | Nettoyé, `1..500` caractères (`MAX_MESSAGE_LENGTH`) ; la borne est inclusive, `501` donne `400` et rien n'est stocké |
| Historique par salon | Au plus `100` messages ; le plus ancien est évincé à la 101ᵉ écriture |
| Valeurs vides | `room`/`author`/`text` composés uniquement d'espaces sont refusés comme des valeurs absentes |
| Salons | Implicites : `join` crée le salon, `leave` conserve l'historique, un salon inconnu se lit comme une liste vide |
| `leave` après écriture | L'instance perd le salon : `message`, `history` et `retract` répondent de nouveau `403` |
| État par connexion | Salons et sujets de notification appartiennent à la connexion ; rejoindre deux fois ne crée qu'une entrée |
| Snapshot HTTP | Lit le même singleton : `GET /api/chat/stats` compte les connexions actives |

## Routes HTTP

| Méthode | Chemin | Succès | Erreurs |
| --- | --- | --- | --- |
| `GET` | `/api/chat/stats` | `200` `{connections, rooms, messages}` | — |
| `GET` | `/api/chat/rooms` | `200` `{rooms: [...]}` noms triés | — |
| `GET` | `/api/chat/rooms/:room` | `200` `{room, messages}`, salon inconnu → liste vide | — |
| `GET` | `/api/chat/rooms/:room/messages/:id` | `200` message | `404 CHAT_MESSAGE_NOT_FOUND` (le salon fait partie de la clé) |

## Essayer

Le plus simple est un onglet console du navigateur :

```js
const ws = new WebSocket("ws://localhost:5718/api/chat")

ws.onmessage = (event) => console.log(JSON.parse(event.data))
ws.onopen = () => {
  ws.send(JSON.stringify({event: "ping", data: {echo: "bonjour"}}))
  ws.send(JSON.stringify({event: "join", data: {room: "general", author: "Ada"}}))
  ws.send(JSON.stringify({event: "message", data: {
    room: "general",
    author: "Ada",
    text: "Premier message temps réel",
  }}))
}
```

Puis vérifiez le snapshot HTTP :

```bash
curl -s http://localhost:5718/api/chat/stats
# {"connections":1,"rooms":1,"messages":1}
curl -s http://localhost:5718/api/chat/rooms
# {"rooms":["general"]}
curl -s http://localhost:5718/api/chat/rooms/general
# {"room":"general","messages":[{"id":"…","author":"Ada","text":"Premier message temps réel",…}]}
```

Ouvrez un second client : il doit rejoindre le salon avant d'écrire (`403`
sinon), puis son `history` contient le message du premier client.

## Tests

```bash
bun run test
```

Le test démarre un vrai serveur Bun sur un port libre, ouvre de véritables
connexions `WebSocket` et vérifie :

| Test | Ce qu'il fige |
| --- | --- |
| Métadonnées du socket | namespace `/chat`, `connect`, `disconnect`, `message:ping`, `event:join` |
| `ping` | `/api/chat` préfixé et `/chat` nu, `connectedAt`, `rooms` vide, `stats.connections` |
| Trame brute | une trame sans `event` est renvoyée par le handler `message` |
| Historique partagé | salons par connexion, `403` avant `join`, `201` à l'écriture, snapshot HTTP |
| Retrait auteur uniquement | non-auteur membre `403`, id inconnu `404`, auteur `200`, HTTP `404 CHAT_MESSAGE_NOT_FOUND` |
| Permalien | `200` dans le bon salon, `404` dans un autre salon |
| Longueur du texte | 500 caractères acceptés, 501 refusés avec le message exact, store intact |
| Normalisation | salon/auteur/texte espacés nettoyés avant stockage et recherche |
| `join` / `leave` idempotents | une seule entrée de salon, `403` après `leave`, `leave` d'un salon inconnu sans effet |
| Garde de `history` | `403` avant `join`, `200 []` après, `403` de nouveau après `leave` |
| Validation des charges utiles | messages `400` exacts pour `room`, `author`, `text`, `id` manquants |
| Plafond d'historique | 101 écritures gardent `m-2 … m-101`, `stats.messages === 100` |
| Ordre de `retract` | `403 Join …` avant la recherche de l'id, puis `403 Only the author …` |
| Agrégats HTTP | `stats`, `rooms` triés, salon inconnu → `200` liste vide |
| Événement inconnu | `404`, le message contient le nom de l'événement, `data: null` |
| Second namespace | `status`, `subscribe`, `unsubscribe` |
| Idempotence des notifications | abonnement en double, désabonnement inconnu, double `reset` |
| Déconnexion | le compteur de connexions revient à `0` |

Le serveur est fermé à la fin : aucun port fixe n'est requis pendant les tests.

## Étapes suivantes

- [`09-events`](../09-events) : bus d'événements versionné pour les flux transverses.
- [`10-scheduler`](../10-scheduler) : cron, intervalles et tâches nommées.
- [`30-hooks`](../30-hooks) : hooks du cycle de vie des requêtes.
