import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {
    MemoryNotifyAdapter,
    NotifyRuntime,
    createNotifyKernel,
} from "@raiton/notify"
import {NotifyController} from "../source/controllers/notify.controller.ts"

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

async function createApp() {
    NotifyRuntime.reset()
    const kernel = await createNotifyKernel({
        capabilities: ["email", "sms", "push", "in-app", "templates", "preferences", "digests"],
        defaultChannels: ["email", "in-app"],
        quietHours: {start: "00:00", end: "00:00", timeZone: "UTC"},
    }, {
        adapter: new MemoryNotifyAdapter(),
        now: () => Date.parse("2026-01-01T12:00:00.000Z"),
    })
    NotifyRuntime.use(kernel)

    const app = new Application({prefix: "/api"})
    compileController(NotifyController, app)
    return app
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

afterEach(() => {
    NotifyRuntime.reset()
})

describe("21 — module @raiton/notify", () => {
    describe("POST /api/notify/welcome", () => {
        it("rend un template et livre sur email et in-app", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/notify/welcome", {name: "Ada"})

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({
                status: "sent",
                template: "welcome",
                rendered: "Bonjour Ada, votre compte est prêt. À bientôt !",
                reason: null,
                deliveries: [
                    {channel: "email", status: "sent", reason: null},
                    {channel: "in-app", status: "delivered", reason: null},
                ],
            })
        })

        it("applique les valeurs par défaut et trimbale le nom fourni", async () => {
            const app = await createApp()
            const empty = await request(app, "POST", "/api/notify/welcome", {})
            const trimmed = await request(app, "POST", "/api/notify/welcome", {name: "  Grace  "})

            expect(empty.body.rendered).toBe("Bonjour Ada, votre compte est prêt. À bientôt !")
            expect(empty.body.deliveries.map((delivery: any) => delivery.channel)).toEqual(["email", "in-app"])
            expect(trimmed.body.rendered).toBe("Bonjour Grace, votre compte est prêt. À bientôt !")
        })

        it("rejette un canal inconnu avec 422 sans rien envoyer", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/notify/welcome", {
                name: "Ada",
                channels: ["email", "carrier-pigeon"],
            })

            expect(reply.statusCode).toBe(422)
            expect(reply.body.errorCode).toBe("NOTIFY_CHANNEL_UNKNOWN")
            expect(reply.body.code).toBe("NOTIFY_CHANNEL_UNKNOWN")
            expect(reply.body.message).toBe("Canal de notification inconnu.")
            // The rejection happens before the kernel is called: no inbox entry.
            const inbox = await request(app, "GET", "/api/notify/inbox")
            expect(inbox.body.count).toBe(0)
        })

        it("passe en undeliverable quand tous les canaux demandés sont désactivés", async () => {
            const app = await createApp()
            await request(app, "POST", "/api/notify/preferences", {channel: "email", enabled: false})
            await request(app, "POST", "/api/notify/preferences", {channel: "in-app", enabled: false})

            const reply = await request(app, "POST", "/api/notify/welcome", {})

            expect(reply.statusCode).toBe(200)
            expect(reply.body.status).toBe("undeliverable")
            expect(reply.body.reason).toBe("no-authorized-channel")
            // The body is still rendered, but neither channel is attempted.
            expect(reply.body.rendered).toBeString()
            expect(reply.body.deliveries).toEqual([
                {channel: "email", status: "skipped", reason: "preference-disabled"},
                {channel: "in-app", status: "skipped", reason: "preference-disabled"},
            ])

            const inbox = await request(app, "GET", "/api/notify/inbox")
            expect(inbox.body.count).toBe(1)
            expect(inbox.body.items[0].status).toBe("undeliverable")
            // Undeliverable in-app notifications still count as unread.
            expect(inbox.body.unread).toBe(1)
        })

        it("traite une liste de canaux vide comme undeliverable sans livraison", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/notify/welcome", {channels: []})

            expect(reply.statusCode).toBe(200)
            expect(reply.body.status).toBe("undeliverable")
            expect(reply.body.reason).toBe("no-authorized-channel")
            expect(reply.body.deliveries).toEqual([])
            // Nothing was delivered on in-app, so the inbox stays empty.
            const inbox = await request(app, "GET", "/api/notify/inbox")
            expect(inbox.body.count).toBe(0)
        })
    })

    describe("POST /api/notify/preview", () => {
        it("prévisualise un template sans envoyer et signale les variables manquantes", async () => {
            const app = await createApp()
            const rendered = await request(app, "POST", "/api/notify/preview", {name: "Grace"})

            expect(rendered.statusCode).toBe(200)
            expect(rendered.body).toEqual({
                template: "welcome",
                version: "1.0.0",
                locale: "fr",
                subject: "Bienvenue Grace",
                body: "Bonjour Grace, votre compte est prêt. À bientôt !",
                missing: [],
                deprecated: false,
            })

            const missing = await request(app, "POST", "/api/notify/preview", {})
            expect(missing.statusCode).toBe(200)
            expect(missing.body.missing).toEqual(["name"])
            expect(missing.body.subject).toBe("Bienvenue {{name}}")
            expect(missing.body.body).toContain("{{name}}")

            const inbox = await request(app, "GET", "/api/notify/inbox")
            expect(inbox.body.count).toBe(0)
        })

        it("renvoie 404 pour un template inconnu", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/notify/preview", {template: "missing"})

            expect(reply.statusCode).toBe(404)
            expect(reply.body.errorCode).toBe("NOTIFY_TEMPLATE_NOT_FOUND")
            expect(reply.body.code).toBe("NOTIFY_TEMPLATE_NOT_FOUND")
        })
    })

    describe("GET /api/notify/templates", () => {
        it("liste les templates versionnés et leurs variables", async () => {
            const app = await createApp()
            const reply = await request(app, "GET", "/api/notify/templates")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.count).toBe(1)
            expect(reply.body.templates[0]).toEqual({
                name: "welcome",
                category: "transactional",
                channels: ["email", "in-app"],
                variables: ["name"],
                currentVersion: "1.0.0",
                versions: [{version: "1.0.0", status: "active", locale: null}],
            })
        })
    })

    describe("POST /api/notify/preferences", () => {
        it("enregistre une préférence et marque le canal comme skipped au prochain envoi", async () => {
            const app = await createApp()
            const preference = await request(app, "POST", "/api/notify/preferences", {
                channel: "in-app",
                category: "transactional",
                enabled: false,
            })

            expect(preference.statusCode).toBe(200)
            expect(preference.body.enabled).toBe(false)

            const reply = await request(app, "POST", "/api/notify/welcome", {name: "Ada"})
            expect(reply.statusCode).toBe(200)
            expect(reply.body.deliveries.find((delivery: any) => delivery.channel === "in-app").status).toBe("skipped")
            expect(reply.body.deliveries.find((delivery: any) => delivery.channel === "in-app").reason).toBe("preference-disabled")
            expect(reply.body.deliveries.find((delivery: any) => delivery.channel === "email").status).not.toBe("skipped")
        })

        it("met à jour la même préférence au lieu d'en créer une seconde", async () => {
            const app = await createApp()
            const disabled = await request(app, "POST", "/api/notify/preferences", {
                channel: "email",
                enabled: false,
            })
            const enabled = await request(app, "POST", "/api/notify/preferences", {
                channel: "email",
                enabled: true,
            })

            expect(disabled.statusCode).toBe(200)
            expect(enabled.statusCode).toBe(200)
            // Same user + channel + category is the upsert key: the id is reused.
            expect(enabled.body.id).toBe(disabled.body.id)
            expect(enabled.body).toEqual({
                id: disabled.body.id,
                userId: "user-1",
                channel: "email",
                category: "transactional",
                enabled: true,
            })

            const reply = await request(app, "POST", "/api/notify/welcome", {})
            expect(reply.body.deliveries.find((delivery: any) => delivery.channel === "email").status).toBe("sent")
        })

        it("rejette un canal inconnu avec 422 NOTIFY_PREFERENCE_INVALID", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/notify/preferences", {
                channel: "fax",
                enabled: false,
            })

            expect(reply.statusCode).toBe(422)
            expect(reply.body.errorCode).toBe("NOTIFY_PREFERENCE_INVALID")
            expect(reply.body.code).toBe("NOTIFY_PREFERENCE_INVALID")
        })
    })

    describe("GET /api/notify/inbox", () => {
        it("expose la boîte in-app après un envoi", async () => {
            const app = await createApp()
            await request(app, "POST", "/api/notify/welcome", {name: "Ada"})

            const reply = await request(app, "GET", "/api/notify/inbox?userId=user-1")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.count).toBe(1)
            expect(reply.body.unread).toBe(1)
            expect(reply.body.items[0].template).toBe("welcome")
            expect(reply.body.items[0].read).toBe(false)
            expect(reply.body.items[0].status).toBe("sent")
            expect(reply.body.items[0].deliveries).toEqual([
                {channel: "email", status: "sent"},
                {channel: "in-app", status: "delivered"},
            ])
        })

        it("ignore les notifications d'un autre utilisateur", async () => {
            const app = await createApp()
            await request(app, "POST", "/api/notify/welcome", {})
            const reply = await request(app, "GET", "/api/notify/inbox?userId=user-2")

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({unread: 0, count: 0, items: []})
        })
    })

    describe("POST /api/notify/inbox/:id/read", () => {
        it("marque une notification comme lue et décrémente le compteur", async () => {
            const app = await createApp()
            await request(app, "POST", "/api/notify/welcome", {})
            const inbox = await request(app, "GET", "/api/notify/inbox")
            const id = inbox.body.items[0].id

            const read = await request(app, "POST", `/api/notify/inbox/${id}/read`, {})

            expect(read.statusCode).toBe(200)
            expect(read.body).toEqual({
                id,
                read: true,
                readAt: "2026-01-01T12:00:00.000Z",
            })

            const after = await request(app, "GET", "/api/notify/inbox")
            expect(after.body.unread).toBe(0)
            expect(after.body.count).toBe(1)
            expect(after.body.items[0].read).toBe(true)
        })

        it("conserve la date de lecture quand la requête est rejouée", async () => {
            const app = await createApp()
            await request(app, "POST", "/api/notify/welcome", {})
            const inbox = await request(app, "GET", "/api/notify/inbox")
            const id = inbox.body.items[0].id

            const first = await request(app, "POST", `/api/notify/inbox/${id}/read`, {})
            const second = await request(app, "POST", `/api/notify/inbox/${id}/read`, {})

            expect(second.statusCode).toBe(200)
            expect(second.body.readAt).toBe(first.body.readAt)
            const after = await request(app, "GET", "/api/notify/inbox")
            expect(after.body.unread).toBe(0)
        })

        it("renvoie 404 pour une notification inconnue", async () => {
            const app = await createApp()
            const reply = await request(app, "POST", "/api/notify/inbox/does-not-exist/read", {})

            expect(reply.statusCode).toBe(404)
            expect(reply.body.errorCode).toBe("NOTIFY_NOTIFICATION_NOT_FOUND")
        })

        it("refuse la lecture par un autre utilisateur avec 403", async () => {
            const app = await createApp()
            await request(app, "POST", "/api/notify/welcome", {})
            const inbox = await request(app, "GET", "/api/notify/inbox")
            const id = inbox.body.items[0].id

            const reply = await request(app, "POST", `/api/notify/inbox/${id}/read`, {userId: "user-2"})

            expect(reply.statusCode).toBe(403)
            expect(reply.body.errorCode).toBe("NOTIFY_PERMISSION_DENIED")
            const after = await request(app, "GET", "/api/notify/inbox")
            expect(after.body.unread).toBe(1)
        })
    })

    describe("GET /api/notify/health", () => {
        it("signale degraded tant que le template n'est pas créé", async () => {
            const app = await createApp()
            const reply = await request(app, "GET", "/api/notify/health")

            expect(reply.statusCode).toBe(200)
            // `health` only observes: the kernel starts without any template.
            expect(reply.body.status).toBe("degraded")
            expect(reply.body.counts.templates).toBe(0)
            expect(reply.body.checks.find((check: any) => check.name === "templates").status).toBe("warn")
        })

        it("expose la santé du kernel notify après la création du template", async () => {
            const app = await createApp()
            await request(app, "GET", "/api/notify/templates")
            const reply = await request(app, "GET", "/api/notify/health")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.adapter).toBe("memory")
            expect(reply.body.capabilities).toContain("templates")
            expect(reply.body.status).toBe("healthy")
            expect(reply.body.counts.templates).toBe(1)
            expect(reply.body.counts.notifications).toBe(0)
            expect(reply.body.checks.every((check: any) => check.status === "pass")).toBe(true)
        })
    })
})
