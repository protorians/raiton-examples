import "reflect-metadata"
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, it} from "bun:test"
import {Application, compileController, compileSocket, getSocketMetadata} from "raiton/core"
import {Runtime, RuntimeType} from "raiton/framework"
import type {RuntimeServerInterface} from "raiton/types"
import {ChatService} from "../source/chat/chat.service.ts"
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

    it("décrémente le compteur de connexions à la fermeture", async () => {
        const socket = await connect("/api/chat")
        await waitFor(() => chatService().stats().connections === 1)

        socket.close()

        await waitFor(() => chatService().stats().connections === 0)
        expect(chatService().stats().connections).toBe(0)
    })
})
