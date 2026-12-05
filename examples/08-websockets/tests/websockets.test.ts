import "reflect-metadata"
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, it} from "bun:test"
import {Application, compileController, compileSocket, getSocketMetadata} from "raiton/core"
import {Runtime, RuntimeType} from "raiton/framework"
import type {RuntimeServerInterface} from "raiton/types"
import {ChatService, MAX_MESSAGE_LENGTH} from "../source/chat/chat.service.ts"
import {ChatController} from "../source/controllers/chat.controller.ts"
import {ChatSocket} from "../source/sockets/chat.socket.ts"
import {NotificationsSocket} from "../source/sockets/notifications.socket.ts"

let app: Application
let server: RuntimeServerInterface
let port: number
const sockets: WebSocket[] = []

function chatService(): ChatService {
    return Application.container.get<ChatService>("ChatService")!
}

async function freePort(): Promise<number> {
    const probe = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: () => new Response("ok"),
    })
    const selected = probe.port
    probe.stop(true)
    if (selected === undefined) throw new Error("Unable to reserve a free port")
    return selected
}

async function connect(path: string): Promise<WebSocket> {
    return await new Promise<WebSocket>((resolve, reject) => {
        const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`)
        sockets.push(socket)
        socket.addEventListener("open", () => resolve(socket), {once: true})
        socket.addEventListener("error", () => reject(new Error(`WebSocket ${path} failed`)), {once: true})
    })
}

function receive(socket: WebSocket, timeoutMs = 2_000): Promise<any> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.removeEventListener("message", onMessage)
            reject(new Error("WebSocket response timeout"))
        }, timeoutMs)

        function onMessage(event: MessageEvent) {
            clearTimeout(timer)
            const data = typeof event.data === "string" ? event.data : String(event.data)
            try {
                resolve(JSON.parse(data))
            } catch {
                resolve(data)
            }
        }

        socket.addEventListener("message", onMessage, {once: true})
    })
}

/** Enregistre l'écoute AVANT l'envoi pour ne pas rater une réponse rapide. */
async function exchange(socket: WebSocket, frame: unknown): Promise<any> {
    const response = receive(socket)
    socket.send(typeof frame === "string" ? frame : JSON.stringify(frame))
    return await response
}

async function waitFor(condition: () => boolean, timeoutMs = 2_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        if (condition()) return
        await Bun.sleep(10)
    }
    throw new Error("Condition not met before timeout")
}

beforeAll(async () => {
    port = await freePort()
    app = new Application({prefix: "/api"})

    compileController(ChatController, app)
    compileSocket(ChatSocket)
    compileSocket(NotificationsSocket)

    const runtime = new Runtime(RuntimeType.Bun)
    await runtime.prepare()
    server = runtime.createServer(app.handle.bind(app), {prefix: "/api"})
    await server.listen(port, "127.0.0.1")
})

beforeEach(() => {
    chatService().clear()
})

afterEach(async () => {
    for (const socket of sockets.splice(0)) {
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
            socket.close()
        }
    }

    // Laisse le runtime exécuter les handlers `disconnect`.
    await Bun.sleep(25)
    chatService().clear()
})

afterAll(async () => {
    await server?.close()
})

describe("08 — websockets", () => {
    it("déclare un namespace et ses handlers", () => {
        const metadata = getSocketMetadata(ChatSocket.prototype)

        expect(metadata.namespace).toBe("/chat")
        expect(metadata.events.some((event) => event.type === "connect")).toBe(true)
        expect(metadata.events.some((event) => event.type === "disconnect")).toBe(true)
        expect(metadata.events.some((event) => event.type === "message" && event.name === "ping")).toBe(true)
        expect(metadata.events.some((event) => event.type === "event" && event.name === "join")).toBe(true)
    })

    it("accepte une connexion avec le préfixe applicatif et répond à `ping`", async () => {
        const socket = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 1)

        const pong = await exchange(socket, {event: "ping", data: {echo: "bonjour"}})

        expect(pong.statusCode).toBe(200)
        expect(pong.message).toBe("pong")
        expect(pong.data.echo).toBe("bonjour")
        expect(pong.data.connectedAt).toBeString()
        expect(pong.data.rooms).toEqual([])
        expect(pong.data.stats.connections).toBe(1)
    })

    it("route aussi une trame brute vers le handler `message`", async () => {
        const socket = await connect("/chat")
        await waitFor(() => chatService().stats().connections === 1)

        // Pas de champ `event` : le runtime choisit le premier handler `message`.
        const pong = await exchange(socket, "ping-brut")

        expect(pong.statusCode).toBe(200)
        expect(pong.data.echo).toBe("ping-brut")
    })

    it("garde l'état de salon par connexion et partage l'historique via le service", async () => {
        const ada = await connect("/api/chat")
        const bob = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 2)

        const joined = await exchange(ada, {
            event: "join",
            data: {room: "general", author: "Ada"},
        })
        expect(joined.statusCode).toBe(200)
        expect(joined.data.rooms).toEqual(["general"])
        expect(joined.data.history).toEqual([])

        // Bob n'a pas rejoint le salon : son instance transiente le refuse.
        const forbidden = await exchange(bob, {
            event: "message",
            data: {room: "general", author: "Bob", text: "salut"},
        })
        expect(forbidden.statusCode).toBe(403)

        const bobJoin = await exchange(bob, {
            event: "join",
            data: {room: "general", author: "Bob"},
        })
        expect(bobJoin.statusCode).toBe(200)

        const sent = await exchange(ada, {
            event: "message",
            data: {room: "general", author: "Ada", text: "bonjour à tous"},
        })
        expect(sent.statusCode).toBe(201)
        expect(sent.data.message.text).toBe("bonjour à tous")
        expect(sent.data.historySize).toBe(1)

        // L'historique est partagé : Bob voit le message d'Ada.
        const history = await exchange(bob, {event: "history", data: {room: "general"}})
        expect(history.statusCode).toBe(200)
        expect(history.data.messages).toHaveLength(1)
        expect(history.data.messages[0].author).toBe("Ada")

        // Les routes HTTP lisent le même singleton.
        const response = await fetch(`http://127.0.0.1:${port}/api/chat/rooms/general`)
        expect(response.status).toBe(200)
        const snapshot = await response.json() as any
        expect(snapshot.room).toBe("general")
        expect(snapshot.messages).toHaveLength(1)
        expect(snapshot.messages[0].text).toBe("bonjour à tous")
    })

    it("autorise seulement l'auteur à retirer un message et renvoie 404 sinon", async () => {
        const ada = await connect("/api/chat")
        const bob = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 2)

        for (const [socket, author] of [[ada, "Ada"], [bob, "Bob"]] as const) {
            const joined = await exchange(socket, {event: "join", data: {room: "general", author}})
            expect(joined.statusCode).toBe(200)
        }

        const sent = await exchange(ada, {
            event: "message",
            data: {room: "general", author: "Ada", text: "à supprimer"},
        })
        expect(sent.statusCode).toBe(201)
        const id = sent.data.message.id as string

        // A joined non-author gets 403, not 404: the message exists but the
        // caller is not allowed to mutate it.
        const forbidden = await exchange(bob, {
            event: "retract",
            data: {room: "general", id, author: "Bob"},
        })
        expect(forbidden.statusCode).toBe(403)
        expect(chatService().history("general")).toHaveLength(1)

        const missing = await exchange(ada, {
            event: "retract",
            data: {room: "general", id: "unknown", author: "Ada"},
        })
        expect(missing.statusCode).toBe(404)

        const retracted = await exchange(ada, {
            event: "retract",
            data: {room: "general", id, author: "Ada"},
        })
        expect(retracted.statusCode).toBe(200)
        expect(retracted.data.historySize).toBe(0)
        expect(chatService().history("general")).toHaveLength(0)

        // The HTTP snapshot uses the same lookup key and the same 404 code.
        const response = await fetch(`http://127.0.0.1:${port}/api/chat/rooms/general/messages/${id}`)
        expect(response.status).toBe(404)
        const body = await response.json() as any
        expect(body.errorCode).toBe("CHAT_MESSAGE_NOT_FOUND")
    })

    it("sert un message unique via HTTP dans le salon attendu", async () => {
        const socket = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 1)

        await exchange(socket, {event: "join", data: {room: "general", author: "Ada"}})
        const sent = await exchange(socket, {
            event: "message",
            data: {room: "general", author: "Ada", text: "permalien"},
        })
        const id = sent.data.message.id as string

        const response = await fetch(`http://127.0.0.1:${port}/api/chat/rooms/general/messages/${id}`)
        expect(response.status).toBe(200)
        const body = await response.json() as any
        expect(body.id).toBe(id)
        expect(body.text).toBe("permalien")

        // The same id in another room must not resolve.
        const wrongRoom = await fetch(`http://127.0.0.1:${port}/api/chat/rooms/other/messages/${id}`)
        expect(wrongRoom.status).toBe(404)
    })

    it("accepte la longueur maximale et refuse un texte plus long", async () => {
        const socket = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 1)
        await exchange(socket, {event: "join", data: {room: "general", author: "Ada"}})

        // The boundary is inclusive: exactly MAX_MESSAGE_LENGTH characters pass.
        const atLimit = "a".repeat(MAX_MESSAGE_LENGTH)
        const accepted = await exchange(socket, {
            event: "message",
            data: {room: "general", author: "Ada", text: atLimit},
        })
        expect(accepted.statusCode).toBe(201)
        expect(accepted.data.message.text).toHaveLength(MAX_MESSAGE_LENGTH)

        const tooLong = await exchange(socket, {
            event: "message",
            data: {room: "general", author: "Ada", text: "a".repeat(MAX_MESSAGE_LENGTH + 1)},
        })
        expect(tooLong.statusCode).toBe(400)
        expect(tooLong.message).toBe(`text is too long (max ${MAX_MESSAGE_LENGTH} characters)`)
        expect(tooLong.data).toBeNull()
        // The rejected frame never reached the store.
        expect(chatService().history("general")).toHaveLength(1)
    })

    it("normalise le salon, l'auteur et le texte avant stockage", async () => {
        const socket = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 1)

        const joined = await exchange(socket, {
            event: "join",
            data: {room: "  general  ", author: "  Ada  "},
        })
        expect(joined.statusCode).toBe(200)
        expect(joined.data.room).toBe("general")
        expect(joined.data.rooms).toEqual(["general"])

        const sent = await exchange(socket, {
            event: "message",
            data: {room: " general ", author: "Ada", text: "  bonjour  "},
        })
        expect(sent.statusCode).toBe(201)
        expect(sent.data.message.room).toBe("general")
        expect(sent.data.message.text).toBe("bonjour")

        // The same room addressed with padding still resolves to the store.
        const history = await exchange(socket, {event: "history", data: {room: " general "}})
        expect(history.data.room).toBe("general")
        expect(history.data.messages).toHaveLength(1)
    })

    it("ne duplique pas un salon rejoint deux fois et refuse d'écrire après leave", async () => {
        const socket = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 1)

        await exchange(socket, {event: "join", data: {room: "general", author: "Ada"}})
        const again = await exchange(socket, {event: "join", data: {room: "general", author: "Ada"}})
        expect(again.data.rooms).toEqual(["general"])

        const sent = await exchange(socket, {
            event: "message",
            data: {room: "general", author: "Ada", text: "toujours là"},
        })
        expect(sent.statusCode).toBe(201)

        const left = await exchange(socket, {event: "leave", data: {room: "general"}})
        expect(left.statusCode).toBe(200)
        expect(left.data.rooms).toEqual([])

        const afterLeave = await exchange(socket, {
            event: "message",
            data: {room: "general", author: "Ada", text: "trop tard"},
        })
        expect(afterLeave.statusCode).toBe(403)
        expect(afterLeave.message).toBe("Join general before writing")
        // Leaving does not erase the shared history.
        expect(chatService().history("general")).toHaveLength(1)

        // Leaving a room that was never joined is a no-op, not an error.
        const noop = await exchange(socket, {event: "leave", data: {room: "inconnu"}})
        expect(noop.statusCode).toBe(200)
        expect(noop.data.rooms).toEqual([])
    })

    it("exige un join avant history, et de nouveau après un leave", async () => {
        const socket = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 1)

        const before = await exchange(socket, {event: "history", data: {room: "general"}})
        expect(before.statusCode).toBe(403)
        expect(before.data).toBeNull()

        await exchange(socket, {event: "join", data: {room: "general", author: "Ada"}})
        const empty = await exchange(socket, {event: "history", data: {room: "general"}})
        expect(empty.statusCode).toBe(200)
        expect(empty.data.messages).toEqual([])

        await exchange(socket, {event: "leave", data: {room: "general"}})
        const after = await exchange(socket, {event: "history", data: {room: "general"}})
        expect(after.statusCode).toBe(403)
        expect(after.message).toBe("Join general before reading")
    })

    it("valide room, author et text sur chaque événement", async () => {
        const socket = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 1)

        const noRoom = await exchange(socket, {event: "join", data: {author: "Ada"}})
        expect(noRoom.statusCode).toBe(400)
        expect(noRoom.message).toBe("room is required")

        const noAuthor = await exchange(socket, {event: "join", data: {room: "general"}})
        expect(noAuthor.statusCode).toBe(400)
        expect(noAuthor.message).toBe("author is required")

        await exchange(socket, {event: "join", data: {room: "general", author: "Ada"}})

        const emptyFrame = await exchange(socket, {event: "message", data: {}})
        expect(emptyFrame.statusCode).toBe(400)
        expect(emptyFrame.message).toBe("room, author and text are required")

        // Whitespace-only values are trimmed to nothing and rejected.
        const blankText = await exchange(socket, {
            event: "message",
            data: {room: "general", author: "Ada", text: "   "},
        })
        expect(blankText.statusCode).toBe(400)
        expect(blankText.message).toBe("room, author and text are required")

        const noId = await exchange(socket, {event: "retract", data: {room: "general", author: "Ada"}})
        expect(noId.statusCode).toBe(400)
        expect(noId.message).toBe("room, id and author are required")
    })

    it("conserve au plus cent messages par salon", async () => {
        const socket = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 1)
        await exchange(socket, {event: "join", data: {room: "general", author: "Ada"}})

        // 101 writes: the oldest message is evicted, the newest is kept.
        for (let index = 1; index <= 101; index += 1) {
            const sent = await exchange(socket, {
                event: "message",
                data: {room: "general", author: "Ada", text: `m-${index}`},
            })
            expect(sent.statusCode).toBe(201)
        }

        const history = await exchange(socket, {event: "history", data: {room: "general"}})
        const texts = (history.data.messages as Array<{text: string}>).map((message) => message.text)
        expect(texts).toHaveLength(100)
        expect(texts[0]).toBe("m-2")
        expect(texts[99]).toBe("m-101")
        expect(chatService().stats().messages).toBe(100)
    })

    it("refuse retract avant le join, puis seulement à l'auteur", async () => {
        const ada = await connect("/api/chat")
        const bob = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 2)
        await exchange(ada, {event: "join", data: {room: "general", author: "Ada"}})

        const sent = await exchange(ada, {
            event: "message",
            data: {room: "general", author: "Ada", text: "privé"},
        })
        const id = sent.data.message.id as string

        // Bob never joined: the membership check answers before the lookup.
        const notJoined = await exchange(bob, {
            event: "retract",
            data: {room: "general", id, author: "Bob"},
        })
        expect(notJoined.statusCode).toBe(403)
        expect(notJoined.message).toBe("Join general before retracting")

        await exchange(bob, {event: "join", data: {room: "general", author: "Bob"}})
        const notAuthor = await exchange(bob, {
            event: "retract",
            data: {room: "general", id, author: "Bob"},
        })
        expect(notAuthor.statusCode).toBe(403)
        expect(notAuthor.message).toBe("Only the author can retract this message")

        const retracted = await exchange(ada, {
            event: "retract",
            data: {room: "general", id, author: "Ada"},
        })
        expect(retracted.statusCode).toBe(200)
        expect(retracted.data).toEqual({room: "general", id, historySize: 0})
    })

    it("reflète le trafic socket dans les routes HTTP agrégées", async () => {
        const ada = await connect("/api/chat")
        const bob = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 2)

        await exchange(ada, {event: "join", data: {room: "zeta", author: "Ada"}})
        await exchange(bob, {event: "join", data: {room: "alpha", author: "Bob"}})
        await exchange(ada, {event: "message", data: {room: "zeta", author: "Ada", text: "z"}})
        await exchange(bob, {event: "message", data: {room: "alpha", author: "Bob", text: "a"}})

        const stats = await fetch(`http://127.0.0.1:${port}/api/chat/stats`)
        expect(await stats.json()).toEqual({connections: 2, rooms: 2, messages: 2})

        const rooms = await fetch(`http://127.0.0.1:${port}/api/chat/rooms`)
        expect(await rooms.json()).toEqual({rooms: ["alpha", "zeta"]})

        // An unknown room is an empty history, not a 404: rooms are implicit.
        const unknown = await fetch(`http://127.0.0.1:${port}/api/chat/rooms/inconnu`)
        expect(unknown.status).toBe(200)
        expect(await unknown.json()).toEqual({room: "inconnu", messages: []})
    })

    it("renvoie une trame stable pour un événement inconnu", async () => {
        const socket = await connect("/api/chat")

        const missing = await exchange(socket, {event: "inconnu", data: {}})

        expect(missing.statusCode).toBe(404)
        expect(missing.message).toContain("inconnu")
        expect(missing.data).toBeNull()
    })

    it("expose un second namespace avec ses propres abonnements", async () => {
        const socket = await connect("/api/notifications")

        const initial = await exchange(socket, {event: "status"})
        expect(initial.statusCode).toBe(200)
        expect(initial.data.topics).toEqual([])

        const subscribed = await exchange(socket, {
            event: "subscribe",
            data: {topic: "builds"},
        })
        expect(subscribed.data.topics).toEqual(["builds"])

        const status = await exchange(socket, {event: "status"})
        expect(status.data.topics).toEqual(["builds"])

        const unsubscribed = await exchange(socket, {
            event: "unsubscribe",
            data: {topic: "builds"},
        })
        expect(unsubscribed.data.topics).toEqual([])
    })

    it("déduplique les abonnements et permet un reset idempotent", async () => {
        const socket = await connect("/api/notifications")

        const first = await exchange(socket, {event: "subscribe", data: {topic: "builds"}})
        const second = await exchange(socket, {event: "subscribe", data: {topic: "builds"}})
        expect(first.data.topics).toEqual(["builds"])
        expect(second.data.topics).toEqual(["builds"])

        // Unsubscribing an unknown topic is a no-op, not an error.
        const unknown = await exchange(socket, {event: "unsubscribe", data: {topic: "deploys"}})
        expect(unknown.statusCode).toBe(200)
        expect(unknown.data.topics).toEqual(["builds"])

        const reset = await exchange(socket, {event: "reset"})
        expect(reset.statusCode).toBe(200)
        expect(reset.data.topics).toEqual([])

        const empty = await exchange(socket, {event: "reset"})
        expect(empty.statusCode).toBe(200)
        expect(empty.data.topics).toEqual([])
    })

    it("décrémente le compteur de connexions à la fermeture", async () => {
        const socket = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 1)

        socket.close()

        await waitFor(() => chatService().stats().connections === 0)
        expect(chatService().stats().connections).toBe(0)
    })
})
