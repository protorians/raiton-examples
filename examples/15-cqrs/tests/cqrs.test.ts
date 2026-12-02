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
} from "../source/tickets/commands.command-handler.ts"
import {
    GetTicketHandler,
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
    GetTicketHandler,
    ListTicketsHandler,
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
        RaitonConfig.reset()
        RaitonConfig.current.set("cqrs", {
            enabled: true,
            maxDepth: 8,
            timeoutMs: 5_000,
        } as any)

        // Répète l'enregistrement global des handlers après les harness.
        createCqrsHarness({handlers: HANDLERS})
        configureCqrsExample()

        const app = createApp()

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
})
