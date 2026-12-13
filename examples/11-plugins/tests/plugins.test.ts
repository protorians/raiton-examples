import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import path from "node:path"
import {
    Application,
    ArtifactRegistry,
    BridgeLoader,
    compileController,
    getPluginMetadata,
    RaitonConfig,
} from "raiton/core"
import {AnalyticsService} from "../source/analytics/analytics.service.ts"
import {StatusController} from "../source/controllers/status.controller.ts"
import {internalPlugin} from "../source/plugins/internal-routes.ts"
import {AnalyticsPlugin} from "../source/plugins/analytics.plugin.ts"
import {TelemetryPlugin} from "../source/plugins/telemetry.plugin.ts"
import {TelemetryService} from "../source/telemetry/telemetry.service.ts"

const projectRoot = path.resolve(import.meta.dir, "..")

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

function telemetry(): TelemetryService {
    return Application.container.get<TelemetryService>("TelemetryService")!
}

function analytics(): AnalyticsService {
    return Application.container.get<AnalyticsService>("AnalyticsService")!
}

/**
 * Monte la même pile que le runtime : les plugins décorés remplacent le scan
 * (`*.plugin.ts`), puis le bridge local ajoute `internalPlugin` et
 * `secureInternalPlugin` depuis `source/artifacts.bridge.ts`.
 */
async function createApp() {
    await RaitonConfig.sync(projectRoot, {force: true})
    await BridgeLoader.load({workdir: projectRoot, development: true})

    const app = new Application({prefix: "/api"})
    await BridgeLoader.mountHooks(app)
    app.register(TelemetryPlugin)
    app.register(AnalyticsPlugin)
    compileController(StatusController, app)
    await BridgeLoader.mount(app)
    return app
}

async function request(
    app: Application,
    method: string,
    url: string,
    body?: unknown,
    headers: Record<string, string> = {},
) {
    const reply = new MockReply()
    const requestHeaders = new Headers(headers)
    if (body !== undefined) requestHeaders.set("content-type", "application/json")
    await app.handle({method, url, headers: requestHeaders, body}, reply as any)
    return reply
}

beforeEach(() => {
    telemetry().clear()
    analytics().clear()
})

afterEach(async () => {
    await BridgeLoader.reset()
    ArtifactRegistry.clear()
    RaitonConfig.reset()
})

describe("11 — plugins", () => {
    it("déclare les plugins et leurs identités stables", () => {
        expect(getPluginMetadata(TelemetryPlugin.prototype).name).toBe("telemetry")
        expect(getPluginMetadata(AnalyticsPlugin.prototype).name).toBe("analytics")
        expect(internalPlugin.name).toBe("internal")
    })

    it("expose les hooks et le middleware du plugin de télémétrie", async () => {
        const app = await createApp()

        const status = await request(app, "GET", "/api/status")
        expect(status.statusCode).toBe(200)
        expect(status.body.status).toBe("ok")
        expect(status.headers.get("x-telemetry")).toBe("on")

        const summary = await request(app, "GET", "/api/telemetry/summary")
        expect(summary.statusCode).toBe(200)
        expect(summary.body.total).toBeGreaterThanOrEqual(1)
        expect(summary.body.averageMs).toBeGreaterThanOrEqual(0)
        expect(summary.body.recent.some((entry: any) => entry.path === "/api/status")).toBe(true)
    })

    it("monte un sous-plugin avec ses propres routes", async () => {
        const app = await createApp()

        const created = await request(app, "POST", "/api/analytics/events", {
            name: "signup",
            props: {plan: "pro"},
        })

        expect(created.statusCode).toBe(201)
        expect(created.body.data.name).toBe("signup")
        expect(created.body.data.props).toEqual({plan: "pro"})

        const summary = await request(app, "GET", "/api/analytics/summary")
        expect(summary.statusCode).toBe(200)
        expect(summary.body.events).toBe(1)
        expect(summary.body.names.signup).toBe(1)
        expect(summary.body.visits).toBeGreaterThanOrEqual(2)
        expect(summary.body.recentEvents[0].name).toBe("signup")
    })

    it("valide le corps du sous-plugin sans fuite d'erreur", async () => {
        const app = await createApp()

        const reply = await request(app, "POST", "/api/analytics/events", {props: {}})

        expect(reply.statusCode).toBe(400)
        expect(reply.body.errorCode).toBe("VALIDATION_ERROR")
        expect(analytics().summary().events).toBe(0)
    })

    it("monte un plugin fonctionnel enregistré explicitement", async () => {
        const app = await createApp()

        const reply = await request(app, "GET", "/api/internal/ping")

        expect(reply.statusCode).toBe(200)
        expect(reply.body.pong).toBe(true)
        expect(reply.body.scope).toBe("internal")
        expect(reply.body.at).toBeString()
    })

    it("ne monte pas deux fois un plugin déjà enregistré", async () => {
        const app = await createApp()
        app.register(TelemetryPlugin)

        const status = await request(app, "GET", "/api/status")
        expect(status.statusCode).toBe(200)

        // Un seul onRequest/onResponse signifie un seul enregistrement.
        expect(telemetry().summary().total).toBe(1)
    })

    it("filtre et plafonne le journal d'événements analytics", async () => {
        const app = await createApp()

        await request(app, "POST", "/api/analytics/events", {name: "signup", props: {plan: "pro"}})
        await request(app, "POST", "/api/analytics/events", {name: "login"})
        await request(app, "POST", "/api/analytics/events", {name: "signup"})

        const all = await request(app, "GET", "/api/analytics/events")
        expect(all.statusCode).toBe(200)
        expect(all.body.data.total).toBe(3)
        expect(all.body.data.name).toBeNull()
        // Newest first: the last tracked event leads the list.
        expect(all.body.data.events.map((event: any) => event.name)).toEqual(["signup", "login", "signup"])
        expect(all.body.data.events[0].props).toEqual({})

        const filtered = await request(app, "GET", "/api/analytics/events?name=signup")
        expect(filtered.body.data.total).toBe(2)
        expect(filtered.body.data.name).toBe("signup")
        expect(filtered.body.data.events.every((event: any) => event.name === "signup")).toBe(true)
        // The original props are preserved on the first signup.
        expect(filtered.body.data.events[1].props).toEqual({plan: "pro"})

        // `limit` caps the page, `total` keeps the match count.
        const capped = await request(app, "GET", "/api/analytics/events?name=signup&limit=1")
        expect(capped.body.data.events).toHaveLength(1)
        expect(capped.body.data.total).toBe(2)

        // A blank name is ignored instead of matching nothing.
        const blank = await request(app, "GET", "/api/analytics/events?name=%20")
        expect(blank.body.data.total).toBe(3)
        expect(blank.body.data.name).toBeNull()

        for (const limit of ["0", "101", "abc", "1.5"]) {
            const invalid = await request(app, "GET", `/api/analytics/events?limit=${limit}`)
            expect(invalid.statusCode).toBe(400)
            expect(invalid.body.errorCode).toBe("VALIDATION_ERROR")
            expect(invalid.body.message).toBe("limit must be an integer between 1 and 100")
            expect(invalid.body.data).toBeUndefined()
        }
    })

    it("bloque une route protégée par un middleware sans appeler next", async () => {
        const app = await createApp()

        const denied = await request(app, "GET", "/api/internal/secure")
        expect(denied.statusCode).toBe(401)
        expect(denied.body).toEqual({
            statusCode: 401,
            error: true,
            message: "x-internal-token requis",
            errorCode: "UNAUTHORIZED",
        })

        const wrong = await request(app, "GET", "/api/internal/secure", undefined, {
            "x-internal-token": "mauvais",
        })
        expect(wrong.statusCode).toBe(401)

        const allowed = await request(app, "GET", "/api/internal/secure", undefined, {
            "x-internal-token": "internal-demo-token",
        })
        expect(allowed.statusCode).toBe(200)
        expect(allowed.body).toEqual({secure: true, scope: "internal-secure"})

        // The blocking middleware belongs to its own scope: ping stays public.
        const ping = await request(app, "GET", "/api/internal/ping")
        expect(ping.statusCode).toBe(200)
        expect(ping.body.pong).toBe(true)
    })

    it("observe le statut réel des réponses, y compris les 404 du framework", async () => {
        const app = await createApp()

        const status = await request(app, "GET", "/api/status")
        expect(status.statusCode).toBe(200)

        const missing = await request(app, "GET", "/api/inconnu")
        expect(missing.statusCode).toBe(404)

        const invalid = await request(app, "POST", "/api/analytics/events", {props: {}})
        expect(invalid.statusCode).toBe(400)

        const summary = telemetry().summary()
        expect(summary.total).toBe(3)
        expect(summary.byStatus).toEqual({"200": 1, "400": 1, "404": 1})

        // The hook records the path and the real status of each request.
        const recent = summary.recent
        expect(recent.some((entry: any) => entry.path === "/api/inconnu" && entry.statusCode === 404)).toBe(true)
        expect(recent.some((entry: any) => entry.path === "/api/analytics/events" && entry.statusCode === 400)).toBe(true)
        // `finish` runs even when the middleware did not add `x-telemetry`.
        expect(missing.headers.get("x-telemetry")).toBe("on")
    })

    it("ne duplique pas les visites quand un plugin est réenregistré", async () => {
        const app = await createApp()
        app.register(AnalyticsPlugin)

        await request(app, "GET", "/api/status")

        // One request, one visit: the second registration is a no-op.
        expect(analytics().summary().visits).toBe(1)
    })

    it("sert la route du contrôleur avec la liste des plugins attendus", async () => {
        const reply = await request(await createApp(), "GET", "/api/status")

        expect(reply.statusCode).toBe(200)
        expect(reply.body.status).toBe("ok")
        expect(reply.body.plugins).toEqual(["telemetry", "analytics", "internal"])
        expect(reply.body.uptimeMs).toBeGreaterThanOrEqual(0)
    })
})
