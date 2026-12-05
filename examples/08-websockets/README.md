# 08 — WebSockets

**English** | [Français](./README.fr.md)

Real time with the Raiton socket decorators: namespaces, connect/disconnect
handlers, raw messages, named events and per-connection state.

- Framework: `raiton` `6.20.1-beta.42`
- Runtime: **Bun** (`>= 1.4`)
- Port: `5718`, global prefix `/api`

## Run the example

```bash
bun run dev:websockets
```

Server: **http://localhost:5718**, prefix `/api`.

- HTTP: `http://localhost:5718/api/chat/stats`
- WebSocket: `ws://localhost:5718/api/chat`
- WebSocket: `ws://localhost:5718/api/notifications`

The application prefix is optional on the socket side: `ws://localhost:5718/chat`
reaches the same namespace as `/api/chat` (the runtime strips the prefix before
it looks up the socket).

## What this example shows

| Artifact | Role |
| --- | --- |
| `source/sockets/chat.socket.ts` | Namespace `/chat`: `ping`, `join`, `message`, `retract`, `history`, `leave` |
| `source/sockets/notifications.socket.ts` | Namespace `/notifications`: `status`, `subscribe`, `unsubscribe`, `reset` |
| `source/chat/chat.service.ts` | Singleton shared by every socket and by the HTTP routes; exports `MAX_MESSAGE_LENGTH` (500) |
| `source/chat/chat.types.ts` | Frame payloads: `JoinRoomInput`, `SendMessageInput`, `RetractMessageInput`, `RoomInput`, `ChatMessage` |
| `source/controllers/chat.controller.ts` | HTTP snapshot of the real-time state |
| `source/main.ts` | Bootstraps the `Application`; sockets are discovered by the artifact scanner |

Key points:

- `@Socket("/chat")` declares the namespace and registers the class in the
  injection container as **transient**: one instance per connection.
- `@OnSocketConnect()` / `@OnSocketDisconnect()` follow the connection life
  cycle. The example maintains a counter in the singleton.
- `@OnSocketMessage("ping")` receives `message` frames (including frames without
  an `event` field).
- `@OnSocketEvent("join")` targets a named event.
- The joined-room list lives on the transient instance: two clients have
  independent lists.
- The history lives in `ChatService` (singleton): messages are visible to other
  sockets and to the HTTP routes.
- Every handler returns `RaitonResponses(...)`; the runtime serialises the
  returned value into a JSON frame for the emitting client.

> The socket runtime shipped in this version answers the emitter. To broadcast a
> message to every client, combine sockets with the event bus (see `09-events`)
> or a dedicated real-time adapter. The example therefore avoids promising a
> broadcast it does not perform.

## Protocol

The client sends a JSON frame `{ event, data }`:

```json
{"event": "join", "data": {"room": "general", "author": "Ada"}}
```

| Case | Response |
| --- | --- |
| Known event | The value returned by the handler |
| Unknown event | `{statusCode: 404, message: "Socket event \"x\" not found", data: null}` |
| Unhandled error | `{statusCode: 500, message: "Internal server error", data: null}` |
| Frame without `event` | Routed to the first `message` handler |

A typical `ping` response:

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

### `/chat` contract

Every handler trims its string inputs (`room`, `author`, `text`, `id`) before
using them, so `"  general  "` and `"general"` address the same room.

| Event | Payload | Success | Errors, in evaluation order |
| --- | --- | --- | --- |
| `ping` | `{echo?: string}` or a raw string frame | `200` `{echo, connectedAt, rooms, stats}` | — |
| `join` | `{room, author}` | `200` `{room, author, rooms, history}` | `400 room is required`, `400 author is required` |
| `message` | `{room, author, text}` | `201` `{message, historySize}` | `400 room, author and text are required` · `400 text is too long (max 500 characters)` · `403 Join <room> before writing` |
| `retract` | `{room, id, author}` | `200` `{room, id, historySize}` | `400 room, id and author are required` · `403 Join <room> before retracting` · `404 Message <id> not found` · `403 Only the author can retract this message` |
| `history` | `{room}` | `200` `{room, messages}` | `400 room is required` · `403 Join <room> before reading` |
| `leave` | `{room}` | `200` `{room, rooms}` | `400 room is required`; an unknown room is a no-op |

### `/notifications` contract

| Event | Payload | Success | Errors |
| --- | --- | --- | --- |
| `status` | — | `200` `{connectedAt, topics}` (sorted) | — |
| `subscribe` | `{topic}` | `200` `{topics}`, duplicates ignored | `400 topic is required` |
| `unsubscribe` | `{topic}` | `200` `{topics}`, unknown topic ignored | `400 topic is required` |
| `reset` | — | `200` `{topics: []}`, idempotent | — |

### Limits and edge cases

| Rule | Behaviour |
| --- | --- |
| Message text | Trimmed, `1..500` characters (`MAX_MESSAGE_LENGTH`); the boundary is inclusive, `501` is a `400` and nothing is stored |
| History per room | At most `100` messages; the oldest is evicted on the 101st write |
| Blank values | Whitespace-only `room`/`author`/`text` are rejected exactly like missing ones |
| Rooms | Implicit: `join` creates the room, `leave` keeps the history, unknown rooms read as an empty list |
| `leave` after writing | The instance loses the room: `message`, `history` and `retract` answer `403` again |
| Per-connection state | Rooms and notification topics belong to the connection; joining twice keeps a single entry |
| HTTP snapshot | Reads the same singleton: `GET /api/chat/stats` counts live connections |

## HTTP routes

| Method | Path | Success | Errors |
| --- | --- | --- | --- |
| `GET` | `/api/chat/stats` | `200` `{connections, rooms, messages}` | — |
| `GET` | `/api/chat/rooms` | `200` `{rooms: [...]}` sorted names | — |
| `GET` | `/api/chat/rooms/:room` | `200` `{room, messages}`, unknown room → empty list | — |
| `GET` | `/api/chat/rooms/:room/messages/:id` | `200` message | `404 CHAT_MESSAGE_NOT_FOUND` (the room is part of the lookup key) |

## Try it

The simplest is a browser console tab:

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

Then check the HTTP snapshot:

```bash
curl -s http://localhost:5718/api/chat/stats
# {"connections":1,"rooms":1,"messages":1}
curl -s http://localhost:5718/api/chat/rooms
# {"rooms":["general"]}
curl -s http://localhost:5718/api/chat/rooms/general
# {"room":"general","messages":[{"id":"…","author":"Ada","text":"Premier message temps réel",…}]}
```

Open a second client: it must join the room before writing (`403` otherwise), and
its `history` then contains the first client's message.

## Tests

```bash
bun run test
```

The test starts a real Bun server on a free port, opens real `WebSocket`
connections and checks:

| Test | What it pins |
| --- | --- |
| Socket metadata | namespace `/chat`, `connect`, `disconnect`, `message:ping`, `event:join` |
| `ping` | prefixed `/api/chat` and bare `/chat`, `connectedAt`, empty `rooms`, `stats.connections` |
| Raw frame | a frame without `event` is echoed by the `message` handler |
| Shared history | per-connection rooms, `403` before `join`, `201` on write, HTTP snapshot |
| Author-only retract | joined non-author `403`, unknown id `404`, author `200`, HTTP `404 CHAT_MESSAGE_NOT_FOUND` |
| Permalink | `200` in the right room, `404` in another room |
| Text length | exactly 500 characters accepted, 501 refused with the exact message, store untouched |
| Normalisation | padded room/author/text are trimmed before storage and lookup |
| Idempotent join / leave | a single room entry, `403` after `leave`, `leave` on an unknown room is a no-op |
| `history` guard | `403` before `join`, `200 []` once joined, `403` again after `leave` |
| Payload validation | exact `400` messages for missing `room`, `author`, `text`, `id` |
| History cap | 101 writes keep `m-2 … m-101`, `stats.messages === 100` |
| Retract ordering | `403 Join …` before the id lookup, then `403 Only the author …` |
| HTTP aggregates | `stats`, sorted `rooms`, unknown room → `200` empty list |
| Unknown event | `404`, message contains the event name, `data: null` |
| Second namespace | `status`, `subscribe`, `unsubscribe` |
| Notification idempotence | duplicate subscribe, unknown unsubscribe, double `reset` |
| Disconnect | the connection counter goes back to `0` |

The server is closed at the end: no fixed port is required during tests.

## Next steps

- [`09-events`](../09-events): a versioned event bus for cross-feature flows.
- [`10-scheduler`](../10-scheduler): cron, interval and named tasks.
- [`30-hooks`](../30-hooks): request lifecycle hooks.
