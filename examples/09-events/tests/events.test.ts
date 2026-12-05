import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {createEventHarness} from "raiton/events"
import {EventSubscriber, OnEvent} from "raiton/framework"
import type {EventHarnessInterface} from "raiton/types"
import {UserRegistered, WelcomeEmailQueued} from "../source/events/user-registered.event.ts"
import {EventsController} from "../source/controllers/events.controller.ts"
import {UsersController} from "../source/controllers/users.controller.ts"
import {UserProjection} from "../source/users/user.projection.ts"
import {UserEventsSubscriber} from "../source/subscribers/user-events.subscriber.ts"

/**
 * Local subscriber used to observe the dead-letter path: it always throws, so
 * the retry policy declared below is exhausted and the envelope is parked.
 */
@EventSubscriber({
    name: "failing",
    transport: "memory",
    queue: "failing",
    concurrency: 1,
    retry: {attempts: 2, backoff: "fixed", baseDelayMs: 1, jitter: false},
    dlq: true,
    idempotency: false,
})
class FailingSubscriber {
    @OnEvent(UserRegistered)
    handle(): void {
        throw new Error("boom")
    }
}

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

function projection(): UserProjection {
    return Application.container.get<UserProjection>("UserProjection")!
}

function createApp() {
    const app = new Application({prefix: "/api"})
    compileController(UsersController, app)
    compileController(EventsController, app)
    return app
}

async function request(
    app: Application,
    method: string,
    url: string,
    body?: unknown,
) {
    const reply = new MockReply()
    const headers = new Headers()

    if (body !== undefined) headers.set("content-type", "application/json")

    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

let harness: EventHarnessInterface | undefined

beforeEach(() => {
    projection().clear()
})

afterEach(async () => {
    await harness?.stop()
    harness = undefined
    projection().clear()
})

describe("09 — events", () => {
    it("valide un contrat et refuse un payload invalide", async () => {
        const valid = await UserRegistered.validate({
            userId: "user_1",
            email: "ada@example.com",
            name: "Ada Lovelace",
            plan: "free",
        })
        expect(valid.success).toBe(true)

        const invalid = await UserRegistered.validate({
            userId: "",
            email: "pas-un-email",
            name: "A",
            plan: "free",
        })
        expect(invalid.success).toBe(false)
        expect(invalid.issues.map((issue) => issue.path)).toContain("email")
        expect(invalid.issues.map((issue) => issue.path)).toContain("name")
    })

    it("traite l'événement, publie l'événement dérivé et conserve la causalité", async () => {
        harness = createEventHarness({
            subscribers: [UserEventsSubscriber],
            contracts: [UserRegistered, WelcomeEmailQueued],
        })
        projection().register({
            userId: "user_ada",
            email: "ada@example.com",
            name: "Ada Lovelace",
            plan: "free",
        })

        await harness.publish(UserRegistered, {
            userId: "user_ada",
            email: "ada@example.com",
            name: "Ada Lovelace",
            plan: "free",
        }, {correlationId: "request-42"})
        await harness.drain()

        const user = projection().find("user_ada")!
        expect(user.welcomeEmailQueued).toBe(true)
        expect(user.timeline).toHaveLength(2)
        expect(user.timeline.map((entry) => entry.event)).toEqual([
            UserRegistered.name,
            WelcomeEmailQueued.name,
        ])
        expect(user.timeline[0].correlationId).toBe("request-42")
        expect(user.timeline[1].causationId).toBe(user.timeline[0].eventId)
        expect(harness.handled(UserRegistered.name)).toHaveLength(1)
        expect(harness.handled(WelcomeEmailQueued.name)).toHaveLength(1)
        expect(harness.dlq()).toHaveLength(0)
    })

    it("ignore un événement rejoué grâce à l'idempotence de l'abonné", async () => {
        harness = createEventHarness({
            subscribers: [UserEventsSubscriber],
            contracts: [UserRegistered, WelcomeEmailQueued],
        })
        projection().register({
            userId: "user_dup",
            email: "dup@example.com",
            name: "Duplicate User",
            plan: "pro",
        })

        const payload = {
            userId: "user_dup",
            email: "dup@example.com",
            name: "Duplicate User",
            plan: "pro" as const,
        }

        await harness.publish(UserRegistered, payload, {id: "fixed-event-id"})
        await harness.publish(UserRegistered, payload, {id: "fixed-event-id"})
        await harness.drain()

        const user = projection().find("user_dup")!
        expect(user.timeline).toHaveLength(2)
        expect(harness.handled(UserRegistered.name)).toHaveLength(1)
    })

    it("publie depuis HTTP puis expose la projection mise à jour", async () => {
        harness = createEventHarness({
            subscribers: [UserEventsSubscriber],
            contracts: [UserRegistered, WelcomeEmailQueued],
        })
        await harness.drain()

        const app = createApp()
        const created = await request(app, "POST", "/api/users", {
            email: "grace@example.com",
            name: "Grace Hopper",
            plan: "pro",
        })

        expect(created.statusCode).toBe(201)
        expect(created.body.data.email).toBe("grace@example.com")
        expect(created.body.event.name).toBe(UserRegistered.name)
        expect(created.body.event.transport).toBe("memory")

        await harness.drain()

        const id = created.body.data.id
        const fetched = await request(app, "GET", `/api/users/${id}`)
        expect(fetched.statusCode).toBe(200)
        expect(fetched.body.welcomeEmailQueued).toBe(true)
        expect(fetched.body.timeline).toHaveLength(2)

        const list = await request(app, "GET", "/api/users")
        expect(list.statusCode).toBe(200)
        expect(list.body.users).toHaveLength(1)
    })

    it("expose la timeline et rejoue l'email de bienvenue de façon idempotente", async () => {
        harness = createEventHarness({
            subscribers: [UserEventsSubscriber],
            contracts: [UserRegistered, WelcomeEmailQueued],
        })
        // Ensure the harness bus is bound before the controller captures EventBus.
        await harness.drain()

        const app = createApp()
        const created = await request(app, "POST", "/api/users", {
            email: "linus@example.com",
            name: "Linus Torvalds",
        })
        expect(created.statusCode).toBe(201)
        const id = created.body.data.id as string
        await harness.drain()

        const timeline = await request(app, "GET", `/api/users/${id}/timeline`)
        expect(timeline.statusCode).toBe(200)
        expect(timeline.body.userId).toBe(id)
        expect(timeline.body.timeline).toHaveLength(2)

        const first = await request(app, "POST", `/api/users/${id}/welcome-email`)
        expect(first.statusCode).toBe(202)
        expect(first.body.data.event.id).toBe(`welcome:${id}`)
        await harness.drain()

        const afterFirst = await request(app, "GET", `/api/users/${id}/timeline`)
        expect(afterFirst.body.timeline).toHaveLength(3)

        // Same deterministic id: the subscriber skips the second delivery.
        const second = await request(app, "POST", `/api/users/${id}/welcome-email`)
        expect(second.statusCode).toBe(202)
        expect(second.body.data.event.id).toBe(first.body.data.event.id)
        await harness.drain()

        const afterSecond = await request(app, "GET", `/api/users/${id}/timeline`)
        expect(afterSecond.body.timeline).toHaveLength(3)

        const missing = await request(app, "GET", "/api/users/inconnu/timeline")
        expect(missing.statusCode).toBe(404)
        expect(missing.body.errorCode).toBe("USER_NOT_FOUND")

        const missingReplay = await request(app, "POST", "/api/users/inconnu/welcome-email")
        expect(missingReplay.statusCode).toBe(404)
        expect(missingReplay.body.errorCode).toBe("USER_NOT_FOUND")
    })

    it("traduit un corps invalide en 400 stable", async () => {
        harness = createEventHarness({
            subscribers: [UserEventsSubscriber],
            contracts: [UserRegistered, WelcomeEmailQueued],
        })

        const reply = await request(createApp(), "POST", "/api/users", {
            email: "pas-un-email",
            name: "A",
        })

        expect(reply.statusCode).toBe(400)
        expect(reply.body.errorCode).toBe("VALIDATION_ERROR")
        expect(projection().all()).toHaveLength(0)
    })

    it("refuse un email déjà inscrit sans publier de second événement", async () => {
        harness = createEventHarness({
            subscribers: [UserEventsSubscriber],
            contracts: [UserRegistered, WelcomeEmailQueued],
        })
        await harness.drain()

        const app = createApp()
        const first = await request(app, "POST", "/api/users", {
            email: "ada@example.com",
            name: "Ada Lovelace",
            plan: "free",
        })
        expect(first.statusCode).toBe(201)
        await harness.drain()

        // Uniqueness is case-insensitive: the same inbox cannot register twice.
        const duplicate = await request(app, "POST", "/api/users", {
            email: "Ada@Example.com",
            name: "Ada Again",
            plan: "pro",
        })
        expect(duplicate.statusCode).toBe(409)
        expect(duplicate.body.errorCode).toBe("EMAIL_ALREADY_REGISTERED")
        expect(duplicate.body.message).toBe("Email déjà utilisé : Ada@Example.com")
        await harness.drain()

        expect(projection().all()).toHaveLength(1)
        expect(harness.received(UserRegistered.name)).toHaveLength(1)
        expect(harness.handled(UserRegistered.name)).toHaveLength(1)
        // The first identity is untouched by the rejected call.
        const stored = projection().findByEmail("ADA@EXAMPLE.COM")!
        expect(stored.name).toBe("Ada Lovelace")
        expect(stored.plan).toBe("free")
        expect(stored.timeline).toHaveLength(2)
    })

    it("expose le catalogue des contrats et le schéma JSON du payload", async () => {
        const app = createApp()

        const catalogue = await request(app, "GET", "/api/events/contracts")
        expect(catalogue.statusCode).toBe(200)
        expect(catalogue.body.contracts).toHaveLength(2)

        const registered = catalogue.body.contracts[0]
        expect(registered).toEqual({
            name: "examples.user.registered",
            version: 1,
            key: "examples.user.registered@1",
            description: "Un utilisateur vient de s'inscrire sur la plateforme",
            payload: {
                type: "object",
                required: ["userId", "email", "name", "plan"],
                properties: {
                    userId: {minLength: 1, type: "string"},
                    email: {format: "email", type: "string"},
                    name: {minLength: 2, maxLength: 80, type: "string"},
                    plan: {
                        anyOf: [
                            {const: "free", type: "string"},
                            {const: "pro", type: "string"},
                        ],
                    },
                },
            },
            examples: [{
                name: "default",
                payload: {
                    userId: "user_1",
                    email: "ada@example.com",
                    name: "Ada Lovelace",
                    plan: "free",
                },
            }],
        })

        const derived = catalogue.body.contracts[1]
        expect(derived.name).toBe(WelcomeEmailQueued.name)
        expect(derived.key).toBe(`${WelcomeEmailQueued.name}@1`)
        expect(derived.payload.required).toEqual(["userId", "email"])
        expect(derived.examples).toEqual([])

        const single = await request(app, "GET", "/api/events/contracts/examples.user.registered")
        expect(single.statusCode).toBe(200)
        expect(single.body.key).toBe("examples.user.registered@1")
    })

    it("renvoie un 404 stable pour un contrat inconnu", async () => {
        const reply = await request(createApp(), "GET", "/api/events/contracts/examples.user.unknown")

        expect(reply.statusCode).toBe(404)
        expect(reply.body.errorCode).toBe("EVENT_CONTRACT_NOT_FOUND")
        expect(reply.body.message).toBe("Contrat inconnu : examples.user.unknown")
    })

    it("fige les bornes du contrat et les issues de validation", async () => {
        const base = {userId: "user_1", email: "ada@example.com", plan: "free"}

        // `name` is 2..80 characters: the upper bound is inclusive.
        const atLimit = await UserRegistered.validate({...base, name: "x".repeat(80)})
        expect(atLimit.success).toBe(true)

        const tooLong = await UserRegistered.validate({...base, name: "x".repeat(81)})
        expect(tooLong.success).toBe(false)
        expect(tooLong.issues).toHaveLength(1)
        expect(tooLong.issues[0]).toMatchObject({
            path: "name",
            code: "invalid_string",
            message: "Expected string length less or equal to 80",
        })

        const badPlan = await UserRegistered.validate({...base, name: "Ada", plan: "enterprise"})
        expect(badPlan.success).toBe(false)
        expect(badPlan.issues.map((issue) => issue.path)).toEqual(["plan"])
        expect(badPlan.issues[0].message).toBe("Expected union value")

        const noId = await UserRegistered.validate({email: base.email, name: "Ada", plan: "free"})
        expect(noId.success).toBe(false)
        expect(noId.issues.every((issue) => issue.path === "userId")).toBe(true)
        expect(noId.issues.some((issue) => issue.message === "Expected required property")).toBe(true)
    })

    it("construit une enveloppe puis la revalide", async () => {
        const envelope = UserRegistered.create({
            userId: "user_1",
            email: "ada@example.com",
            name: "Ada Lovelace",
            plan: "free",
        })

        expect(envelope.id).toStartWith("evt_")
        expect(envelope.name).toBe("examples.user.registered")
        expect(envelope.version).toBe(1)
        expect(envelope.headers).toEqual({
            "content-type": "application/json",
            "x-raiton-producer": "raiton",
            "x-raiton-schema": "examples.user.registered@1",
        })

        const parsed = await UserRegistered.parse(envelope)
        expect(parsed.payload).toEqual(envelope.payload)

        // The envelope identity is part of the contract: a renamed envelope is
        // refused instead of being silently coerced.
        await expect(UserRegistered.parse({...envelope, name: "examples.user.other"}))
            .rejects.toMatchObject({
                code: "EVENT_ENVELOPE_INVALID",
                message: "Envelope identity examples.user.other@1 does not match examples.user.registered@1",
            })
    })

    it("conserve l'enveloppe en DLQ après épuisement des tentatives", async () => {
        harness = createEventHarness({
            subscribers: [FailingSubscriber],
            contracts: [UserRegistered],
        })

        const payload = {
            userId: "user_fail",
            email: "fail@example.com",
            name: "Failing User",
            plan: "free" as const,
        }
        const receipt = await harness.publish(UserRegistered, payload, {correlationId: "request-99"})
        await harness.drain()

        const dead = harness.dlq()
        expect(dead).toHaveLength(1)
        expect(dead[0]).toMatchObject({
            subscriber: "failing",
            transport: "memory",
            // The subscriber asks for 2 retries: one attempt plus two retries.
            attempts: 3,
        })
        expect(dead[0].original.id).toBe(receipt.id)
        expect(dead[0].original.payload).toEqual(payload)
        expect(dead[0].original.correlationId).toBe("request-99")
        expect(dead[0].error.name).toBe("EventError")
        expect(dead[0].error.message).toContain("after 3 attempt(s)")
        expect(dead[0].error.message).toContain("boom")

        // A failed handler is not acknowledged, so it is absent from `handled`.
        expect(harness.handled(UserRegistered.name)).toHaveLength(0)
    })
})
