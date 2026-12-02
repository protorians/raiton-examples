# 08 — WebSockets

Temps réel avec les décorateurs socket de Raiton : namespaces, handlers de
connexion/déconnexion, messages bruts, événements nommés et état par connexion.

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
| `source/sockets/chat.socket.ts` | Namespace `/chat` : `ping`, `join`, `message`, `history`, `leave` |
| `source/sockets/notifications.socket.ts` | Namespace `/notifications` : `subscribe`, `unsubscribe`, `status` |
| `source/chat/chat.service.ts` | Singleton partagé par tous les sockets et les routes HTTP |
| `source/controllers/chat.controller.ts` | Snapshot HTTP de l'état temps réel |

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
| Événement inconnu | `{statusCode: 404, message: "Socket event ... not found", data: null}` |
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

## Parcours de démonstration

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
curl http://localhost:5718/api/chat/stats
curl http://localhost:5718/api/chat/rooms/general
```

Ouvrez un second client : il doit rejoindre le salon avant d'écrire (`403`
sinon), puis son `history` contient le message du premier client.

## Routes HTTP

| Méthode | Chemin | Description |
| --- | --- | --- |
| `GET` | `/api/chat/stats` | Connexions actives, salons et nombre de messages |
| `GET` | `/api/chat/rooms` | Liste des salons connus |
| `GET` | `/api/chat/rooms/:room` | Historique d'un salon |

## Tests

```bash
bun run test
```

Le test démarre un vrai serveur Bun sur un port libre, ouvre de véritables
connexions `WebSocket` et vérifie :

- les métadonnées du socket (namespace et handlers) ;
- `ping` avec et sans préfixe applicatif ;
- une trame brute routée vers le handler `message` ;
- l'état de salon par connexion et le refus `403` avant `join` ;
- l'historique partagé entre deux sockets et visible en HTTP ;
- le statut `404` d'un événement inconnu ;
- le second namespace et ses abonnements ;
- la décrémentation du compteur à la déconnexion.

Le serveur est fermé à la fin : aucun port fixe n'est requis pendant les tests.
