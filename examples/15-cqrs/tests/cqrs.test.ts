import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import {
    Application,
    compileController,
    createCqrsHarness,
    CqrsRegistry,
    executeCqrsAsync,
    getCqrsAsyncResult,
    RaitonConfig,
} from "raiton/core"
import {idempotencyMiddleware, MemoryIdempotencyStore} from "raiton/cqrs"
import type {CqrsAsyncReceiptInterface} from "raiton/types"
import {TicketsController} from "../source/controllers/tickets.controller.ts"
import {TicketJobsController} from "../source/controllers/ticket-jobs.controller.ts"
import {configureCqrsExample} from "../source/tickets/cqrs.setup.ts"
import {
    AssignTicket,
    CloseTicket,
    CreateTicket,
    GetTicket,
    ListTickets,
    type Ticket,
} from "../source/tickets/ticket.contracts.ts"
import {
    AssignTicketHandler,
    CloseTicketHandler,
    CreateTicketHandler,
    ReopenTicketHandler,
} from "../source/tickets/commands.command-handler.ts"
import {
    GetTicketHandler,
    GetTicketStatsHandler,
    ListTicketsHandler,
} from "../source/tickets/queries.query-handler.ts"
import {TicketRepository} from "../source/tickets/ticket.repository.ts"

class MockReply {
    statusCode = 200
    headers = new Headers()
    body: any

    status(code: number) {
        this.statusCode = code
        return this
    }

    header(name: string, value: string) {
        this.headers.set(name, value)
        return this
    }

    send(body: any) {
        this.body = body
        return this
    }
}

const HANDLERS = [
    CreateTicketHandler,
    AssignTicketHandler,
    CloseTicketHandler,
    ReopenTicketHandler,
    GetTicketHandler,
    ListTicketsHandler,
    GetTicketStatsHandler,
]

function tickets(): TicketRepository {
    return Application.container.get<TicketRepository>("TicketRepository")!
}

function createApp() {
    const app = new Application({prefix: "/api"})
    compileController(TicketsController, app)
    compileController(TicketJobsController, app)
    return app
}

/**
 * Montage HTTP complet : registre CQRS global, idempotence applicative puis
 * contrôleurs. À appeler avant chaque test HTTP puisque les bus sont globaux.
 */
function prepareHttp() {
    RaitonConfig.reset()
    RaitonConfig.current.set("cqrs", {
        enabled: true,
        maxDepth: 8,
        timeoutMs: 5_000,
    } as any)
    createCqrsHarness({handlers: HANDLERS})
    configureCqrsExample()
    return createApp()
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 2_000): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        if (await check()) return
        await Bun.sleep(10)
    }
    throw new Error("Condition not met before timeout")
}

beforeEach(() => {
    tickets().clear()
})

afterEach(() => {
    RaitonConfig.reset()
})

describe("15 — CQRS", () => {
    it("déclare une commande et une requête avec un handler unique", () => {
        const harness = createCqrsHarness({handlers: HANDLERS})
        expect(harness).toBeDefined()

        expect(CqrsRegistry.handlers("command").map((handler) => handler.name)).toContain("tickets.create")
        expect(CqrsRegistry.handlers("query").map((handler) => handler.name)).toContain("tickets.get")
        expect(CqrsRegistry.versions("command", "tickets.create")).toEqual([1])
        expect(CqrsRegistry.versions("command", "tickets.reopen")).toEqual([1])
        expect(CqrsRegistry.versions("query", "tickets.stats")).toEqual([1])
    })

    it("exécute les commandes puis lit le résultat par les requêtes", async () => {
        const harness = createCqrsHarness({handlers: HANDLERS})

        const created = await harness.command<Ticket>(CreateTicket, {
            title: "Écran cassé",
            priority: "high",
        })

        expect(created.id).toBeString()
        expect(created.status).toBe("open")
        expect(created.priority).toBe("high")

        const assigned = await harness.command<Ticket>(AssignTicket, {
            id: created.id,
            assignee: "Ada",
        })
        expect(assigned.status).toBe("assigned")
        expect(assigned.assignee).toBe("Ada")

        const fetched = await harness.query<Ticket>(GetTicket, {id: created.id})
        expect(fetched.title).toBe("Écran cassé")

        const list = await harness.query<Ticket[]>(ListTickets, {status: "assigned"})
        expect(list).toHaveLength(1)

        const closed = await harness.command<Ticket>(CloseTicket, {id: created.id})
        expect(closed.status).toBe("closed")
    })

    it("valide le payload de commande avant le handler", async () => {
        const harness = createCqrsHarness({handlers: HANDLERS})

        await expect(harness.command(CreateTicket, {title: "x"})).rejects.toMatchObject({
            code: "COMMAND_VALIDATION_ERROR",
            statusCode: 400,
        })
        expect(tickets().list()).toHaveLength(0)
    })

    it("refuse un doublon grâce au middleware d'idempotence", async () => {
        const store = new MemoryIdempotencyStore()
        const harness = createCqrsHarness({
            handlers: [CreateTicketHandler],
            middlewares: [idempotencyMiddleware(store, 60_000)],
        })

        const metadata = {idempotencyKey: "create-ticket-42"}
        const first = await harness.command<Ticket>(CreateTicket, {title: "Ticket unique"}, metadata)
        expect(first.id).toBeString()

        await expect(
            harness.command(CreateTicket, {title: "Ticket unique"}, metadata),
        ).rejects.toMatchObject({code: "CQRS_IDEMPOTENCY_CONFLICT"})

        expect(tickets().list()).toHaveLength(1)
    })

    it("retourne un reçu asynchrone puis le résultat final", async () => {
        const harness = createCqrsHarness({handlers: [CreateTicketHandler]})
        const message = CreateTicket.create({title: "Traitement asynchrone", priority: "low"})

        const receipt = await executeCqrsAsync<Ticket>(harness.commands, message)
        expect(["queued", "running"]).toContain(receipt.status)
        expect(receipt.kind).toBe("command")

        let current: CqrsAsyncReceiptInterface<Ticket> | undefined
        await waitFor(async () => {
            current = await getCqrsAsyncResult<Ticket>(receipt.id)
            return current?.status === "completed"
        })

        expect(current!.result?.title).toBe("Traitement asynchrone")
        expect(current!.completedAt).toBeString()
    })

    it("expose commandes, requêtes, erreurs stables et jobs asynchrones en HTTP", async () => {
        const app = prepareHttp()

        const created = await request(app, "POST", "/api/tickets", {
            title: "Imprimante hors ligne",
            priority: "normal",
        })
        expect(created.statusCode).toBe(201)
        const id = created.body.data.id

        const invalid = await request(app, "POST", "/api/tickets", {title: "x"})
        expect(invalid.statusCode).toBe(400)
        expect(invalid.body.errorCode).toBe("COMMAND_VALIDATION_ERROR")

        const assigned = await request(app, "POST", `/api/tickets/${id}/assign`, {assignee: "Grace"})
        expect(assigned.statusCode).toBe(200)
        expect(assigned.body.status).toBe("assigned")

        const filtered = await request(app, "GET", "/api/tickets?status=assigned")
        expect(filtered.body.tickets).toHaveLength(1)

        const fetched = await request(app, "GET", `/api/tickets/${id}`)
        expect(fetched.body.assignee).toBe("Grace")

        const closed = await request(app, "POST", `/api/tickets/${id}/close`)
        expect(closed.body.status).toBe("closed")

        const missing = await request(app, "GET", `/api/tickets/${crypto.randomUUID()}`)
        expect(missing.statusCode).toBe(404)
        expect(missing.body.errorCode).toBe("TICKET_NOT_FOUND")

        const queued = await request(app, "POST", "/api/ticket-jobs", {title: "Job ticket"})
        expect(queued.statusCode).toBe(202)
        expect(["queued", "running"]).toContain(queued.body.data.status)

        const receiptId = queued.body.data.id
        await waitFor(async () => {
            const receipt = await getCqrsAsyncResult(receiptId)
            return receipt?.status === "completed"
        })

        const receipt = await request(app, "GET", `/api/ticket-jobs/${receiptId}`)
        expect(receipt.statusCode).toBe(200)
        expect(receipt.body.status).toBe("completed")
        expect(receipt.body.result.title).toBe("Job ticket")
    })

    it("applique la machine à états fermeture puis réouverture", async () => {
        const app = prepareHttp()
        const created = await request(app, "POST", "/api/tickets", {title: "Chaise instable"})
        const id = created.body.data.id

        const assigned = await request(app, "POST", `/api/tickets/${id}/assign`, {assignee: "Ada"})
        expect(assigned.body.assignee).toBe("Ada")

        const closed = await request(app, "POST", `/api/tickets/${id}/close`)
        expect(closed.statusCode).toBe(200)
        expect(closed.body.status).toBe("closed")
        // La fermeture conserve l'assigné : rien n'est effacé implicitement.
        expect(closed.body.assignee).toBe("Ada")

        const reopened = await request(app, "POST", `/api/tickets/${id}/reopen`)
        expect(reopened.statusCode).toBe(200)
        expect(reopened.body.status).toBe("open")
        // La réouverture retire l'assigné : le ticket redevient non assigné.
        expect("assignee" in reopened.body).toBe(false)

        // Un ticket ouvert n'est pas réouvrable : 409 stable, pas de no-op.
        const twice = await request(app, "POST", `/api/tickets/${id}/reopen`)
        expect(twice.statusCode).toBe(409)
        expect(twice.body.errorCode).toBe("TICKET_NOT_REOPENABLE")
        expect(twice.body.message).toBe(`Le ticket ${id} n'est pas fermé (open)`)

        // Après réouverture, l'assignation redevient possible.
        const reassigned = await request(app, "POST", `/api/tickets/${id}/assign`, {assignee: "Grace"})
        expect(reassigned.statusCode).toBe(200)
        expect(reassigned.body.status).toBe("assigned")
    })

    it("refuse l'assignation d'un ticket fermé", async () => {
        const app = prepareHttp()
        const created = await request(app, "POST", "/api/tickets", {title: "Serveur bruyant"})
        const id = created.body.data.id

        await request(app, "POST", `/api/tickets/${id}/close`)

        const denied = await request(app, "POST", `/api/tickets/${id}/assign`, {assignee: "Ada"})
        expect(denied.statusCode).toBe(409)
        expect(denied.body.errorCode).toBe("TICKET_NOT_ASSIGNABLE")
        expect(denied.body.statusCode).toBe(409)

        // L'état reste fermé : la commande refusée n'a rien écrit.
        const still = await request(app, "GET", `/api/tickets/${id}`)
        expect(still.body.status).toBe("closed")
        expect("assignee" in still.body).toBe(false)
    })

    it("agrège les tickets par statut et priorité via /stats", async () => {
        const app = prepareHttp()

        await request(app, "POST", "/api/tickets", {title: "Ticket haut", priority: "high"})
        const second = await request(app, "POST", "/api/tickets", {title: "Ticket assigné"})
        const third = await request(app, "POST", "/api/tickets", {title: "Ticket fermé", priority: "low"})

        await request(app, "POST", `/api/tickets/${second.body.data.id}/assign`, {assignee: "Ada"})
        await request(app, "POST", `/api/tickets/${third.body.data.id}/close`)

        // `stats` est déclaré avant `/:id` : le segment statique gagne.
        const stats = await request(app, "GET", "/api/tickets/stats")
        expect(stats.statusCode).toBe(200)
        expect(stats.body).toEqual({
            total: 3,
            open: 1,
            assigned: 1,
            closed: 1,
            highPriority: 1,
        })

        // La requête est en lecture seule : aucun compteur ne bouge.
        const again = await request(app, "GET", "/api/tickets/stats")
        expect(again.body).toEqual(stats.body)
    })

    it("traduit une clé d'idempotence rejouée en 409 sans doublon", async () => {
        const app = prepareHttp()
        const idempotencyKey = crypto.randomUUID()
        const payload = {title: "Paiement unique", idempotencyKey}

        const first = await request(app, "POST", "/api/tickets", payload)
        expect(first.statusCode).toBe(201)

        const second = await request(app, "POST", "/api/tickets", payload)
        expect(second.statusCode).toBe(409)
        expect(second.body.errorCode).toBe("CQRS_IDEMPOTENCY_CONFLICT")

        const list = await request(app, "GET", "/api/tickets")
        expect(list.body.tickets).toHaveLength(1)
        expect(list.body.tickets[0].id).toBe(first.body.data.id)

        // Une autre clé crée bien un second ticket.
        const other = await request(app, "POST", "/api/tickets", {
            title: "Paiement unique",
            idempotencyKey: crypto.randomUUID(),
        })
        expect(other.statusCode).toBe(201)
        expect((await request(app, "GET", "/api/tickets")).body.tickets).toHaveLength(2)
    })

    it("applique les bornes du schéma de création", async () => {
        const app = prepareHttp()

        const cases = [
            {body: {title: "x"}, label: "titre d'un caractère"},
            {body: {title: "y".repeat(121)}, label: "titre de 121 caractères"},
            {body: {title: "Priorité invalide", priority: "urgent"}, label: "priorité inconnue"},
            {body: {}, label: "corps vide"},
        ]

        for (const entry of cases) {
            const reply = await request(app, "POST", "/api/tickets", entry.body)
            expect(reply.statusCode).toBe(400)
            expect(reply.body.errorCode).toBe("COMMAND_VALIDATION_ERROR")
            expect(reply.body.data).toBeUndefined()
        }

        const short = await request(app, "POST", "/api/tickets", {title: "ok"})
        expect(short.statusCode).toBe(201)
        expect(short.body.data.title).toBe("ok")

        const long = await request(app, "POST", "/api/tickets", {title: "z".repeat(120)})
        expect(long.statusCode).toBe(201)
        expect(long.body.data.title).toHaveLength(120)

        // Les deux refus n'ont rien créé.
        expect((await request(app, "GET", "/api/tickets")).body.tickets).toHaveLength(2)
    })

    it("valide les paramètres de requête et d'URL avant le handler", async () => {
        const app = prepareHttp()

        const badStatus = await request(app, "GET", "/api/tickets?status=done")
        expect(badStatus.statusCode).toBe(400)
        expect(badStatus.body.errorCode).toBe("QUERY_VALIDATION_ERROR")
        expect(badStatus.body.message).toBe('Invalid query payload for "tickets.list"')

        const badId = await request(app, "GET", "/api/tickets/not-a-uuid")
        expect(badId.statusCode).toBe(400)
        expect(badId.body.errorCode).toBe("QUERY_VALIDATION_ERROR")
        expect(badId.body.message).toBe('Invalid query payload for "tickets.get"')

        const badAssignee = await request(app, "POST", `/api/tickets/${crypto.randomUUID()}/assign`, {
            assignee: "",
        })
        expect(badAssignee.statusCode).toBe(400)
        expect(badAssignee.body.errorCode).toBe("COMMAND_VALIDATION_ERROR")
        expect(badAssignee.body.message).toBe('Invalid command payload for "tickets.assign"')
    })

    it("répond 404 pour toute commande visant un ticket absent", async () => {
        const app = prepareHttp()
        const id = crypto.randomUUID()

        const actions = [
            await request(app, "POST", `/api/tickets/${id}/assign`, {assignee: "Ada"}),
            await request(app, "POST", `/api/tickets/${id}/close`),
            await request(app, "POST", `/api/tickets/${id}/reopen`),
        ]

        for (const reply of actions) {
            expect(reply.statusCode).toBe(404)
            expect(reply.body.errorCode).toBe("TICKET_NOT_FOUND")
            expect(reply.body.message).toBe(`Ticket introuvable : ${id}`)
        }
    })

    it("expose un job asynchrone en échec sans masquer la validation", async () => {
        const app = prepareHttp()

        // Le reçu est renvoyé immédiatement, même si le handler échoue.
        const queued = await request(app, "POST", "/api/ticket-jobs", {title: "x"})
        expect(queued.statusCode).toBe(202)
        expect(queued.body.data.status).toBe("failed")
        expect(queued.body.data.errorCode).toBe("COMMAND_VALIDATION_ERROR")
        expect(queued.body.data.error.code).toBe("COMMAND_VALIDATION_ERROR")
        expect(queued.body.data.completedAt).toBeString()

        const receipt = await request(app, "GET", `/api/ticket-jobs/${queued.body.data.id}`)
        expect(receipt.statusCode).toBe(200)
        expect(receipt.body.status).toBe("failed")
        expect(receipt.body.errorCode).toBe("COMMAND_VALIDATION_ERROR")

        const missing = await request(app, "GET", `/api/ticket-jobs/${crypto.randomUUID()}`)
        expect(missing.statusCode).toBe(404)
        expect(missing.body.errorCode).toBe("CQRS_RECEIPT_NOT_FOUND")
        expect(missing.body.message).toBe("Reçu introuvable")
    })
})
