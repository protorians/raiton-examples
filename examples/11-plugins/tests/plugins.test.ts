import "reflect-metadata"
import {beforeEach, describe, expect, it} from "bun:test"
import {Application, compileController, getPluginMetadata} from "raiton/core"
import {AnalyticsService} from "../source/analytics/analytics.service.ts"
import {StatusController} from "../source/controllers/status.controller.ts"
import {internalPlugin} from "../source/plugins/internal-routes.ts"
import {AnalyticsPlugin} from "../source/plugins/analytics.plugin.ts"
import {TelemetryPlugin} from "../source/plugins/telemetry.plugin.ts"
import {TelemetryService} from "../source/telemetry/telemetry.service.ts"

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

function createApp() {
    const app = new Application({prefix: "/api"})
    app.register(TelemetryPlugin)
    app.register(AnalyticsPlugin)
    app.register(internalPlugin)
    compileController(StatusController, app)
    return app
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

beforeEach(() => {
    telemetry().clear()
    analytics().clear()
})

describe("11 — plugins", () => {
    it("déclare les plugins et leurs identités stables", () => {
        expect(getPluginMetadata(TelemetryPlugin.prototype).name).toBe("telemetry")
        expect(getPluginMetadata(AnalyticsPlugin.prototype).name).toBe("analytics")
        expect(internalPlugin.name).toBe("internal")
    })

    it("expose les hooks et le middleware du plugin de télémétrie", async () => {
        const app = createApp()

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
        const app = createApp()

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
        const app = createApp()

        const reply = await request(app, "POST", "/api/analytics/events", {props: {}})

        expect(reply.statusCode).toBe(400)
        expect(reply.body.errorCode).toBe("VALIDATION_ERROR")
        expect(analytics().summary().events).toBe(0)
    })

    it("monte un plugin fonctionnel enregistré explicitement", async () => {
        const app = createApp()

        const reply = await request(app, "GET", "/api/internal/ping")

        expect(reply.statusCode).toBe(200)
        expect(reply.body.pong).toBe(true)
        expect(reply.body.scope).toBe("internal")
        expect(reply.body.at).toBeString()
    })

    it("ne monte pas deux fois un plugin déjà enregistré", async () => {
        const app = createApp()
        app.register(TelemetryPlugin)

        const status = await request(app, "GET", "/api/status")
        expect(status.statusCode).toBe(200)

        // Un seul onRequest/onResponse signifie un seul enregistrement.
        expect(telemetry().summary().total).toBe(1)
    })
})
