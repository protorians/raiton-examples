import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {createEventHarness} from "raiton/events"
import type {EventHarnessInterface} from "raiton/types"
import {UserRegistered, WelcomeEmailQueued} from "../source/events/user-registered.event.ts"
import {UsersController} from "../source/controllers/users.controller.ts"
import {UserProjection} from "../source/users/user.projection.ts"
import {UserEventsSubscriber} from "../source/subscribers/user-events.subscriber.ts"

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
})
