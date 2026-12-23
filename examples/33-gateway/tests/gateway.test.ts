import "reflect-metadata"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import path from "node:path"
import {Application, ArtifactRegistry, BridgeLoader, compileController, Raiton, RaitonConfig} from "raiton/core"
import {GatewayRuntime, type GatewayKernel} from "@raiton/gateway"
import {GatewayDemoController} from "../source/controllers/gateway-demo.controller.ts"
import {
    DEMO_TOKENS,
    demoGatewayTransport,
    resetDemoTelemetry,
} from "../source/gateway/demo.ts"

const projectRoot = path.resolve(import.meta.dir, "..")
const TEST_SECRET = "gateway-example-test-secret-0123456789"
process.env.GATEWAY_TOKEN_SECRET = TEST_SECRET

const ADMIN_HEADERS = {
    "x-raiton-scopes": "gateway:admin",
    "x-actor-id": "demo-admin",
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

async function waitForGateway(): Promise<GatewayKernel> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
        const kernel = GatewayRuntime.current
        if (kernel) {
            // Let GatewayPlugin.setup finish its async tail (started event, hooks).
            await new Promise((resolve) => setTimeout(resolve, 0))
            return kernel
        }
        await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error("GatewayRuntime was not configured by the bridged GatewayPlugin")
}

async function boot() {
    await RaitonConfig.sync(projectRoot, {force: true})
    const state = await BridgeLoader.load({workdir: projectRoot, development: true})

    const app = new Application({prefix: "/api"})
    // The router resolves artifact hooks from the active thread application.
    ;(Raiton as any).thread = {application: app}
    // Same order as the runtime: artifact hooks, scanned controllers, then
    // every remaining bridge artifact (including the bridged plugin).
    await BridgeLoader.mountHooks(app)
    compileController(GatewayDemoController, app)
    await BridgeLoader.mount(app)

    const kernel = await waitForGateway()
    return {app, state, kernel}
}

interface RequestOptions {
    body?: unknown
    headers?: Record<string, string>
}

async function request(
    app: Application,
    method: string,
    url: string,
    options: RequestOptions = {},
) {
    const reply = new MockReply()
    const headers = new Headers(options.headers ?? {})
    if (options.body !== undefined) headers.set("content-type", "application/json")
    await app.handle({
        method,
        url,
        headers,
        ...(options.body !== undefined ? {body: options.body} : {}),
    }, reply as any)
    return reply
}

beforeEach(() => {
    resetDemoTelemetry()
})

afterEach(async () => {
    GatewayRuntime.reset()
    await BridgeLoader.reset()
    ArtifactRegistry.clear()
    RaitonConfig.reset()
    Raiton.resetThread()
    resetDemoTelemetry()
})

describe("33 — @raiton/gateway", () => {
    it("découvre et monte le Bolt via package.json#raiton.artifacts sans enregistrement manuel", async () => {
        const {app, state} = await boot()

        expect(state.loaded).toBe(true)
        expect(state.packages).toEqual(["@raiton/gateway"])
        expect(state.unresolved).toEqual([])
        expect(state.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([])

        const fromPackage = state.artifacts.filter(
            (artifact) => artifact.origin === "package" && artifact.package === "@raiton/gateway",
        )
        expect(fromPackage.length).toBeGreaterThan(0)
        expect(fromPackage.some((artifact) => artifact.kind === "plugin" && artifact.name === "GatewayPlugin")).toBe(true)
        expect(fromPackage.some((artifact) => artifact.kind === "controller" && artifact.name === "GatewayController")).toBe(true)
        expect(app.plugins.map((plugin) => plugin.name)).toContain("raiton-gateway")

        const project = RaitonConfig.toObject() as any
        expect(project.gateway.module.capabilities).toEqual([
            "foundation",
            "registry",
            "routing",
            "identity",
            "policies",
            "edge",
            "resilience",
            "observability",
        ])
        expect(typeof project.gateway.hooks.authorizeControlPlane).toBe("function")
        expect(typeof project.gateway.hooks.authenticate).toBe("function")
        expect(typeof project.gateway.transport.send).toBe("function")
        expect(typeof project.gateway.resolveHost).toBe("function")
    })

    it("expose un plan de contrôle sain et fail-closed sans scope gateway:admin", async () => {
        const {app} = await boot()

        const health = await request(app, "GET", "/api/gateway/health")
        expect(health.statusCode).toBe(200)
        expect(health.body).toMatchObject({
            status: "healthy",
            adapter: "memory",
            capabilities: [
                "foundation",
                "registry",
                "routing",
                "identity",
                "policies",
                "edge",
                "resilience",
                "observability",
            ],
        })
        expect(health.body.checks.every((check: any) => check.status === "pass")).toBe(true)

        const denied = await request(app, "GET", "/api/gateway/services")
        expect(denied.body).toMatchObject({
            error: true,
            code: "GATEWAY_CONTROL_PLANE_UNAUTHORIZED",
            status: 403,
        })

        await request(app, "GET", "/api/gateway-demo/overview")

        const services = await request(app, "GET", "/api/gateway/services", {headers: ADMIN_HEADERS})
        expect(services.statusCode).toBe(200)
        expect(services.body).toEqual([expect.objectContaining({name: "orders", status: "active"})])

        const routes = await request(app, "GET", "/api/gateway/routes", {headers: ADMIN_HEADERS})
        expect(routes.body).toEqual([expect.objectContaining({name: "orders-edge", mode: "edge", status: "active"})])

        const policies = await request(app, "GET", "/api/gateway/policies", {headers: ADMIN_HEADERS})
        expect(policies.body).toEqual([expect.objectContaining({name: "orders-read", effect: "allow"})])

        const revisions = await request(app, "GET", "/api/gateway/revisions", {headers: ADMIN_HEADERS})
        expect(revisions.body).toEqual([expect.objectContaining({revision: 1, status: "published"})])
    })

    it("initialise les données de démonstration une seule fois par kernel", async () => {
        const {app} = await boot()

        const first = await request(app, "GET", "/api/gateway-demo/overview")
        const second = await request(app, "GET", "/api/gateway-demo/overview")

        expect(first.statusCode).toBe(200)
        expect(first.body).toMatchObject({
            plugin: "raiton-gateway",
            environment: "default",
            health: {status: "healthy", adapter: "memory"},
            seed: {
                service: {name: "orders", endpoints: ["http://orders.internal"]},
                identity: {status: "active"},
                policy: {name: "orders-read", effect: "allow", requiredScopes: ["orders:read"]},
                route: {
                    name: "orders-edge",
                    mode: "edge",
                    match: {pathPrefix: "/orders", method: "GET"},
                    rewrite: {replacePrefix: "/v1"},
                },
                revision: {revision: 1},
                consumers: [
                    {id: "consumer-1", name: "Demo storefront"},
                    {id: "consumer-2", name: "Demo limited client"},
                ],
            },
        })
        expect(first.body.seed.service.id).toBeString()
        expect(first.body.seed.route.id).toBeString()
        expect(first.body.seed.revision.checksum).toBeString()
        expect(second.body.seed.service.id).toBe(first.body.seed.service.id)
        expect(second.body.seed.revision.checksum).toBe(first.body.seed.revision.checksum)

        expect(JSON.stringify(first.body)).not.toContain(TEST_SECRET)
        expect(first.body.demoPrincipals.map((principal: any) => principal.token)).toEqual([
            DEMO_TOKENS.consumer,
            DEMO_TOKENS.readonly,
            DEMO_TOKENS.outsider,
            DEMO_TOKENS.admin,
        ])
    })

    it("autorise une requête edge, nettoie les en-têtes, réécrit le chemin et audite la décision", async () => {
        const {app} = await boot()

        const reply = await request(app, "POST", "/api/gateway-demo/edge", {
            body: {
                token: DEMO_TOKENS.consumer,
                path: "/orders/42",
                headers: {
                    "x-user-id": "spoofed-admin",
                    "x-internal-token": "must-be-stripped",
                    "x-trace": "demo-trace",
                },
            },
        })

        expect(reply.statusCode).toBe(200)
        expect(reply.body).toMatchObject({
            allowed: true,
            status: 200,
            headers: {"x-orders-upstream": "demo"},
            body: {
                order: {id: "42", status: "confirmed", customer: "demo-customer"},
                upstream: "orders.internal",
                path: "/v1/42",
            },
        })

        const call = demoGatewayTransport.listCalls().at(-1)!
        expect(call.method).toBe("GET")
        expect(call.url).toBe("http://orders.internal/v1/42")
        expect(call.headerNames).not.toContain("authorization")
        expect(call.headerNames).not.toContain("x-user-id")
        expect(call.headerNames).not.toContain("x-internal-token")
        expect(call.headerNames).toContain("x-raiton-gateway-context")
        expect(call.headerNames).toContain("x-raiton-gateway-correlation-id")
        expect(call.headerNames).toContain("x-gateway-demo")
        expect(call.hasGatewayContext).toBe(true)

        const audited = await request(app, "GET", "/api/gateway-demo/audit")
        expect(audited.statusCode).toBe(200)
        expect(audited.body.count).toBe(1)
        expect(audited.body.decisions[0]).toMatchObject({
            actorId: "consumer-1",
            actorType: "consumer",
            action: "proxy",
            mode: "edge",
            outcome: "allow",
            reasonCode: "OK",
            statusCode: 200,
            policyIds: [expect.any(String)],
        })
        expect(JSON.stringify(audited.body)).not.toContain("must-be-stripped")
        expect(JSON.stringify(audited.body)).not.toContain("spoofed-admin")

        const overview = await request(app, "GET", "/api/gateway-demo/overview")
        expect(overview.body.spans.at(-1)).toMatchObject({
            name: "gateway.request",
            attributes: {
                mode: "edge",
                outcome: "allow",
                reasonCode: "OK",
                statusCode: 200,
            },
        })
    })

    it("refuse en fail-closed un scope absent, un appelant hors politique, un credential invalide ou une route inconnue", async () => {
        const {app} = await boot()

        const cases = [
            {body: {token: DEMO_TOKENS.readonly, path: "/orders/42"}, code: "GATEWAY_TOKEN_SCOPE", status: 403},
            {body: {token: DEMO_TOKENS.outsider, path: "/orders/42"}, code: "GATEWAY_POLICY_DENIED", status: 403},
            {body: {token: "unknown-token", path: "/orders/42"}, code: "GATEWAY_CREDENTIAL_INVALID", status: 401},
            {body: {token: "", path: "/orders/42"}, code: "GATEWAY_CREDENTIAL_INVALID", status: 401},
            {body: {token: DEMO_TOKENS.consumer, path: "/unknown"}, code: "GATEWAY_ROUTE_NOT_FOUND", status: 404},
            {body: {token: DEMO_TOKENS.consumer, path: "/orders/42", method: "POST"}, code: "GATEWAY_ROUTE_NOT_FOUND", status: 404},
        ]

        for (const testCase of cases) {
            const reply = await request(app, "POST", "/api/gateway-demo/edge", {body: testCase.body})
            expect(reply.statusCode).toBe(200)
            expect(reply.body).toMatchObject({
                allowed: false,
                code: testCase.code,
                status: testCase.status,
            })
        }
        expect(demoGatewayTransport.listCalls()).toEqual([])

        const audited = await request(app, "GET", "/api/gateway-demo/audit")
        expect(audited.body.count).toBe(cases.length)
        expect(audited.body.decisions.every((decision: any) => decision.outcome === "deny")).toBe(true)
        expect(audited.body.decisions.map((decision: any) => decision.reasonCode)).toEqual(
            expect.arrayContaining(cases.map((testCase) => testCase.code)),
        )
    })

    it("simule une décision de routage et d'autorisation sans toucher l'amont", async () => {
        const {app} = await boot()

        const allowed = await request(app, "POST", "/api/gateway-demo/simulate", {body: {}})
        expect(allowed.statusCode).toBe(200)
        expect(allowed.body).toMatchObject({
            allowed: true,
            reasonCode: "OK",
            policyIds: [expect.any(String)],
            scopes: ["orders:read"],
        })
        expect(allowed.body.matchedRouteId).toBeString()
        expect(allowed.body.routeId).toBe(allowed.body.matchedRouteId)

        const missingScope = await request(app, "POST", "/api/gateway-demo/simulate", {
            body: {path: "/orders/42", method: "GET", scopes: []},
        })
        expect(missingScope.body).toMatchObject({allowed: false, reasonCode: "GATEWAY_TOKEN_SCOPE"})

        const unknownRoute = await request(app, "POST", "/api/gateway-demo/simulate", {
            body: {path: "/unknown", method: "GET", scopes: ["orders:read"]},
        })
        expect(unknownRoute.body).toMatchObject({
            matchedRouteId: null,
            routeId: null,
            allowed: false,
            reasonCode: "GATEWAY_ROUTE_NOT_FOUND",
        })
        expect(demoGatewayTransport.listCalls()).toEqual([])
        expect(allowed.body.matchedRouteId).not.toBeNull()
    })

    it("émet et vérifie un jeton de service court sans exposer le secret", async () => {
        const {app, kernel} = await boot()

        const issued = await request(app, "POST", "/api/gateway-demo/token", {
            body: {audience: "orders", scopes: ["orders:read"]},
        })
        expect(issued.statusCode).toBe(200)
        expect(issued.body).toMatchObject({
            tokenType: "Bearer",
            claims: {aud: "orders", scp: ["orders:read"]},
            verified: {
                subject: issued.body.claims.sub,
                audience: "orders",
                scopes: ["orders:read"],
            },
        })
        expect(issued.body.token).toBeString()
        expect(issued.body.expiresAt).toBeString()
        expect(issued.body.claims.sub).toBeString()
        expect(issued.body.token).not.toContain(TEST_SECRET)
        expect(JSON.stringify(issued.body)).not.toContain(TEST_SECRET)

        const verified = await kernel.identity.verifyToken(issued.body.token, {
            audience: "orders",
            requiredScopes: ["orders:read"],
            skipReplay: true,
        })
        expect(verified).toMatchObject({
            sub: issued.body.claims.sub,
            aud: "orders",
            scp: ["orders:read"],
        })

        await expect(
            kernel.identity.verifyToken(issued.body.token, {audience: "other", skipReplay: true}),
        ).rejects.toMatchObject({code: "GATEWAY_TOKEN_AUDIENCE"})

        const defaults = await request(app, "POST", "/api/gateway-demo/token", {body: {}})
        expect(defaults.statusCode).toBe(200)
        expect(defaults.body).toMatchObject({
            claims: {aud: "orders", scp: ["orders:read"]},
            verified: {audience: "orders", scopes: ["orders:read"]},
        })
    })
})
